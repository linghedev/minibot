/**
 * macOS 设备执行器用系统 Ruby 逐段打开并复核目录。文件操作相对已打开的描述符，Git 与诊断命令在
 * 已打开的目录中启动并受各自的 Seatbelt 策略约束。预检只使用描述符的元数据。
 */

/** 由设备 Runner 固定传给系统 Ruby，操作参数只从 stdin 解码。 */
export const deviceWorker = String.raw`
require 'json'
require 'base64'
require 'digest'
require 'fiddle'
require 'securerandom'

def function(name, arguments, result = Fiddle::TYPE_INT)
  types = { int: Fiddle::TYPE_INT, pointer: Fiddle::TYPE_VOIDP }
  Fiddle::Function.new(Fiddle::Handle::DEFAULT[name], arguments.map { |arg| types.fetch(arg) }, result)
end

OPEN_AT = function('openat', [:int, :pointer, :int, :int])
UNLINK_AT = function('unlinkat', [:int, :pointer, :int])
RENAME_AT = function('renameatx_np', [:int, :pointer, :int, :pointer, :int])
ACL_GET = function('acl_get_fd_np', [:int, :int], Fiddle::TYPE_VOIDP)
ACL_ENTRY = function('acl_get_entry', [:pointer, :int, :pointer])
ACL_TAG = function('acl_get_tag_type', [:pointer, :pointer])
ACL_FREE = function('acl_free', [:pointer])
STAT_FS = function('fstatfs64', [:int, :pointer])
CHDIR = function('fchdir', [:int])
SAFE_OPEN = 0x21001000 | File::NONBLOCK
DIRECTORY = 0x00100000
METADATA = 0x00008000
RENAME_EXCL = 4
RENAME_NOFOLLOW_ANY = 16
UID = Process.euid
GIT_MAX_ENTRIES = 50_000
GIT_REDIRECTS = %w[commondir objects/info/alternates objects/info/http-alternates].freeze
GIT_ARGS = {
  'status' => %w[status --porcelain=v1 --branch --untracked-files=normal --ignore-submodules=all --no-ahead-behind --no-renames],
  'log' => %w[log --ignore-missing -n20 --format=%h%x20%s --encoding=UTF-8 --no-show-signature --no-notes
              --no-decorate --no-patch --no-color HEAD --],
  'branch' => ['for-each-ref', '--count=100', '--format=%(HEAD) %(refname:lstrip=2)', 'refs/heads/']
}.freeze
GIT_ENV = {
  'LANG' => 'C.UTF-8', 'GIT_DIR' => '.git', 'GIT_COMMON_DIR' => '.git', 'GIT_WORK_TREE' => '.',
  'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => '/dev/null',
  'GIT_OPTIONAL_LOCKS' => '0', 'GIT_ATTR_NOSYSTEM' => '1', 'GIT_NO_REPLACE_OBJECTS' => '1',
  'GIT_NO_LAZY_FETCH' => '1', 'GIT_ALLOW_PROTOCOL' => '', 'GIT_TERMINAL_PROMPT' => '0',
  'GIT_EXEC_PATH' => '/var/empty'
}.freeze
GIT_CONFIG = %w[
  --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null -c core.untrackedCache=false
  -c core.excludesFile=/dev/null -c core.attributesFile=/dev/null -c core.quotePath=true -c color.ui=false
].freeze

class Rejected < StandardError; end

def reject(code)
  raise Rejected, code
end

def at(parent, name, flags, optional = false)
  fd = OPEN_AT.call(parent.fileno, name, flags | SAFE_OPEN, 0600)
  return File.for_fd(fd, (flags & File::WRONLY) == 0 ? 'rb' : 'wb') if fd >= 0
  return nil if optional && Fiddle.last_error == Errno::ENOENT::Errno
  reject('denied')
end

def acl_safe?(io)
  acl = ACL_GET.call(io.fileno, 0x100)
  return Fiddle.last_error == Errno::ENOENT::Errno if acl.null?
  begin
    entry = Fiddle::Pointer.malloc(Fiddle::SIZEOF_VOIDP)
    tag = Fiddle::Pointer.malloc(Fiddle::SIZEOF_INT)
    which = 0
    while ACL_ENTRY.call(acl, which, entry) == 0
      return false unless ACL_TAG.call(entry.ptr, tag) == 0 && tag[0, Fiddle::SIZEOF_INT].unpack1('i!') == 2
      which = -1
    end
    Fiddle.last_error == Errno::EINVAL::Errno
  ensure
    ACL_FREE.call(acl)
  end
end

def path_matches?(io, path)
  buffer = "\0" * 1024
  io.fcntl(50, buffer) == 0 && buffer.split("\0", 2)[0].b == path.b
end

def directory(io, path, inside, private_dir = false)
  stat = io.stat
  mode = stat.mode
  reject('denied') unless stat.directory? && path_matches?(io, path) && acl_safe?(io)
  if inside
    reject('denied') unless stat.uid == UID && (mode & (private_dir ? 0077 : 0022)).zero?
  else
    reject('denied') unless [0, UID].include?(stat.uid) && ((mode & 0022).zero? || (mode & 01000) != 0)
  end
  [stat.dev, stat.ino, stat.uid, mode, stat.birthtime.to_r.to_s]
end

def file_info(io)
  stat = io.stat
  reject('denied') unless stat.file? && stat.nlink == 1 && stat.uid == UID && (stat.mode & 0022).zero? && acl_safe?(io)
  [stat.dev, stat.ino, stat.uid, stat.mode, stat.nlink, stat.size, stat.birthtime.to_r.to_s,
   stat.mtime.to_r.to_s, stat.ctime.to_r.to_s]
end

def move(parent, name, other_parent, other_name)
  RENAME_AT.call(parent.fileno, name, other_parent.fileno, other_name, RENAME_EXCL | RENAME_NOFOLLOW_ANY) == 0
end

def check_deadline(request)
  reject('expired') if Process.clock_gettime(Process::CLOCK_REALTIME, :millisecond) >= request.fetch('deadline')
end

def audit_git(io, path, git_path, root_device, request, remaining)
  reject('changed') unless CHDIR.call(io.fileno) == 0 && path_matches?(io, path)
  git_prefix = git_path + '/'
  Dir.each_child('.') do |name|
    remaining -= 1
    reject('limit') if remaining < 0
    check_deadline(request)
    child_path = path + '/' + name
    metadata = child_path.start_with?(git_prefix)
    reject('denied') if metadata && GIT_REDIRECTS.include?(child_path.delete_prefix(git_prefix).downcase)
    # 工作树的链接可出现在状态结果里。执行 Git 时，实际指向目录外的文件仍受隔离策略限制。
    next if !metadata && File.lstat(name).symlink?
    item = at(io, name, METADATA)
    begin
      reject('denied') unless item.stat.dev == root_device
      if item.stat.directory?
        child = at(io, name, DIRECTORY)
        begin
          reject('changed') unless item.stat.ino == child.stat.ino && item.stat.dev == child.stat.dev
          directory(child, child_path, true)
          remaining = audit_git(child, child_path, git_path, root_device, request, remaining)
        ensure
          child.close
        end
        reject('changed') unless CHDIR.call(io.fileno) == 0 && path_matches?(io, path)
      else
        file_info(item)
      end
    ensure
      item.close
    end
  end
  remaining
end

def execute_git(request, current, path, git, git_path, git_identity)
  args = GIT_ARGS.fetch(request.fetch('op'))
  if request.fetch('op') == 'status'
    audit_git(current, path, git_path, git_identity.first, request, GIT_MAX_ENTRIES)
  else
    audit_git(git, git_path, git_path, git_identity.first, request, GIT_MAX_ENTRIES)
  end
  reject('changed') unless directory(git, git_path, true) == git_identity
  reject('changed') unless CHDIR.call(current.fileno) == 0 && path_matches?(current, path)
  check_deadline(request)
  executable = request.fetch('gitProgram')
  exec(GIT_ENV, ['/usr/bin/sandbox-exec', 'sandbox-exec'], '-D', 'EXE=' + executable,
       '-D', 'TARGET=' + path, '-D', 'GIT_DIR=' + git_path, *request.fetch('gitSandbox'),
       executable, *GIT_CONFIG, *args, unsetenv_others: true, close_others: true)
end

def prepare(request)
  root = request.fetch('root')
  parts = root.split('/').reject(&:empty?)
  current = File.open('/')
  path = ''
  chain = []
  root_device = nil
  parts.each_with_index do |part, index|
    child = at(current, part, DIRECTORY)
    current.close
    current = child
    path += '/' + part
    last = index == parts.length - 1
    chain << directory(current, path, last, last)
    root_device = chain.last.first if last
  end
  reject('changed') if request['rootIdentity'] && request['rootIdentity'] != chain
  return { rootIdentity: chain } if request['phase'] == 'inspect'

  action = request.fetch('action')
  relative = request['relative']
  entries = relative && relative != '.' ? relative.split('/') : []
  is_file = ['read', 'create', 'update', 'delete', 'office'].include?(action)
  name = entries.pop if is_file
  entries.each do |part|
    child = at(current, part, DIRECTORY)
    current.close
    current = child
    path += '/' + part
    chain << directory(current, path, true)
    reject('denied') if current.stat.dev != root_device
  end
  target = is_file ? path + '/' + name : path
  file = at(current, name, METADATA, action == 'create') if is_file
  reject('changed') if action == 'create' && file
  if file
    reject('denied') unless path_matches?(file, target)
    info = file_info(file)
    reject('denied') if info.first != root_device
    reject('limit') if ['read', 'office'].include?(action) && info[5] > request.fetch('limit')
  end
  if action == 'git'
    git_path = target + '/.git'
    git = at(current, '.git', DIRECTORY)
    git_identity = directory(git, git_path, true)
    reject('denied') unless git_identity.first == root_device
    head = at(git, 'HEAD', METADATA)
    begin
      reject('denied') unless path_matches?(head, git_path + '/HEAD') && file_info(head).first == root_device
    ensure
      head.close
    end
    info = [git_identity, request.fetch('op'), request.fetch('gitProgram')]
  end
  fingerprint = Digest::SHA256.hexdigest(JSON.generate([action, target, chain, info]))
  return { target: target, fingerprint: fingerprint } if request['phase'] == 'prepare'
  reject('changed') unless request.fetch('fingerprint') == fingerprint
  check_deadline(request)

  case action
  when 'read', 'office'
    opened = at(current, name, File::RDONLY)
    reject('changed') unless path_matches?(opened, target) && file_info(opened) == info
    check_deadline(request)
    bytes = opened.read(request.fetch('limit') + 1) || ''
    reject('limit') if bytes.bytesize > request.fetch('limit')
    reject('changed') unless path_matches?(opened, target) && file_info(opened) == info
    { data: Base64.strict_encode64(bytes) }
  when 'git'
    execute_git(request, current, path, git, git_path, git_identity)
  when 'disk'
    buffer = Fiddle::Pointer.malloc(4096)
    reject('unavailable') unless STAT_FS.call(current.fileno, buffer) == 0
    block_size, _io_size, blocks, _free, available = buffer[0, 32].unpack('LLQQQ')
    { total: blocks * block_size, available: available * block_size }
  when 'command'
    reject('changed') unless CHDIR.call(current.fileno) == 0 && path_matches?(current, target)
    check_deadline(request)
    command = request.fetch('argv')
    exec(['/usr/bin/sandbox-exec', 'sandbox-exec'], '-D', 'EXE=' + command.first,
         '-D', 'TARGET=' + path, '-p', request.fetch('commandProfile'), *command, close_others: true)
  when 'create'
    temp = '.minibot-device-' + SecureRandom.hex(16)
    begin
      reject('changed') unless CHDIR.call(current.fileno) == 0
      flags = File::WRONLY | File::CREAT | File::EXCL | SAFE_OPEN
      written = File.for_fd(IO.sysopen(temp, flags, 0600), 'wb')
      written.write(request.fetch('text'))
      written.fsync
      check_deadline(request)
      reject('changed') unless path_matches?(current, path) && move(current, temp, current, name)
      current.fsync
    ensure
      UNLINK_AT.call(current.fileno, temp, 0) if written
    end
    {}
  when 'update'
    opened = at(current, name, File::WRONLY)
    reject('changed') unless path_matches?(opened, target) && file_info(opened) == info
    text = request.fetch('text')
    check_deadline(request)
    opened.write(text)
    opened.truncate(text.bytesize)
    opened.fsync
    {}
  when 'delete'
    reject('changed') unless path_matches?(file, target) && file_info(file) == info
    temp = '.minibot-device-' + SecureRandom.hex(16)
    check_deadline(request)
    reject('changed') unless move(current, name, current, temp)
    # 只删除移入的原 inode。如果移入时名称被替换，尽力把它移回原名。
    begin
      staged = at(current, temp, METADATA)
      reject('changed') unless file_info(staged)[0...-1] == info[0...-1]
      reject('changed') unless UNLINK_AT.call(current.fileno, temp, 0x8000) == 0
    rescue Rejected
      raise '无法还原目标' unless move(current, temp, current, name)
      raise
    end
    current.fsync
    {}
  end
end

begin
  puts JSON.generate(prepare(JSON.parse(STDIN.read)))
rescue Rejected => error
  puts JSON.generate({ error: error.message })
rescue StandardError
  puts JSON.generate({ error: 'unknown' })
end
`;
