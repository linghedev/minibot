/**
 * macOS 工作区的文件进程只执行这段固定代码。stdin 传参数和内容，stdio 之外的权限由调用方的 Seatbelt 策略决定。
 * O_NOFOLLOW_ANY 让内核在打开时拒绝路径中的任何符号链接，文件类型和链接数以打开后的描述符为准。
 */

/** 由 runner 传给系统 Perl 的固定文件处理入口。 */
export const workspaceWorker = String.raw`
use strict;
use warnings;
use Fcntl qw(:DEFAULT :mode);
use Errno qw(ENOENT EEXIST);
use Encode qw(encode);
use File::Path qw(remove_tree);
use JSON::PP qw(decode_json encode_json);
use MIME::Base64 qw(decode_base64 encode_base64);

my $no_symlinks = 0x20000000;
my $directory = 0x00100000;
my $request = decode_json(do { local $/; <STDIN> });
my $path = encode("UTF-8", $request->{path});
my $action = $request->{action};

sub regular {
  my ($path, $missing_ok) = @_;
  if (!sysopen(my $fh, $path, O_RDONLY | O_NONBLOCK | $no_symlinks)) {
    return if $missing_ok && $! == ENOENT;
    die "无法打开普通文件：$!\n";
  } else {
    my @info = stat($fh);
    die "路径是一个目录\n" if @info && S_ISDIR($info[2]);
    die "路径不是单链接的普通文件\n" unless @info && S_ISREG($info[2]) && $info[3] == 1;
    return ($fh, @info);
  }
}

sub directory {
  my ($path) = @_;
  sysopen(my $fd, $path, O_RDONLY | $directory | $no_symlinks)
    or die "无法打开目录：$!\n";
  my @verified = stat($fd);
  opendir(my $dir, $path) or die "无法列出目录：$!\n";
  my @opened = stat($dir);
  die "目录已被替换\n" unless @verified && @opened
    && $verified[0] == $opened[0] && $verified[1] == $opened[1];
  return $dir;
}

my @links;

sub check_links {
  my ($path, $depth) = @_;
  die "工作区目录嵌套太深\n" if $depth > 64;
  my $dir = directory($path);
  while (defined(my $name = readdir($dir))) {
    next if $name eq "." || $name eq "..";
    die "工作区文件数量超过隔离检查上限\n" if --$request->{remaining} < 0;
    my $child = "$path/$name";
    my @info = lstat($child);
    die "工作区目录内容已变化\n" unless @info;
    if (S_ISDIR($info[2])) {
      check_links($child, $depth + 1);
    } elsif (S_ISLNK($info[2])) {
      my $link = readlink($child);
      die "工作区目录内容已变化\n" unless defined $link;
      push @links, [encode_base64($child, ""), encode_base64($link, "")];
    } elsif (!(S_ISREG($info[2]) && $info[3] == 1)) {
      die "工作区内有硬链接或特殊文件\n";
    }
  }
}

sub ensure_parents {
  my ($path, $root) = @_;
  my @parents = split m{/}, substr($path, length($root) + 1);
  pop @parents;
  for my $part (@parents) {
    $root .= "/$part";
    if (!mkdir($root, 0700) && $! != EEXIST) { die "无法创建目录：$!\n"; }
    directory($root);
  }
}

sub read_bytes {
  my ($fh, $max) = @_;
  my $content = "";
  while (length($content) <= $max) {
    my $got = sysread($fh, my $chunk, 65536);
    die "读取文件失败：$!\n" unless defined $got;
    last unless $got;
    $content .= $chunk;
  }
  return $content;
}

if ($action eq "scan") {
  check_links($path, 0);
  print encode_json(\@links);
} elsif ($action eq "cache-list") {
  my $dir = directory($path);
  my @items;
  while (defined(my $name = readdir($dir))) {
    next unless $name =~ /\A[A-Za-z0-9_-]+\z/;
    my $message = "$path/$name";
    my @info = lstat($message);
    next unless @info && S_ISDIR($info[2]);
    my $ids = directory($message);
    my $size = 0;
    while (defined(my $id = readdir($ids))) {
      next unless $id =~ /\A[A-Za-z0-9_-]+\z/;
      my @entry = lstat("$message/$id");
      next unless @entry && S_ISDIR($entry[2]);
      my $files = directory("$message/$id");
      while (defined(my $file = readdir($files))) {
        next if $file eq "." || $file eq "..";
        my @meta = lstat("$message/$id/$file");
        $size += $meta[7] if @meta && S_ISREG($meta[2]);
      }
    }
    push @items, { name => $name, size => $size, mtimeMs => $info[9] * 1000 };
  }
  print encode_json(\@items);
} elsif ($action eq "cache-remove" || $action eq "cache-touch") {
  for my $name (@{$request->{names}}) {
    die "附件缓存名称无效\n" unless $name =~ /\A[A-Za-z0-9_-]+\z/;
    my $message = "$path/$name";
    my @info = lstat($message);
    next unless @info && S_ISDIR($info[2]);
    if ($action eq "cache-remove") {
      remove_tree($message, { safe => 1 });
    } else {
      utime(undef, undef, $message);
    }
  }
} elsif ($action eq "list") {
  my $dir = directory($path);
  my @names;
  while (defined(my $name = readdir($dir))) {
    next if $name eq "." || $name eq "..";
    die "目录条目过多\n" if @names >= 4096;
    my @info = lstat("$path/$name");
    die "目录内容已变化\n" unless @info;
    my $kind = S_ISDIR($info[2]) ? "directory"
             : S_ISLNK($info[2]) ? "symlink"
             : S_ISREG($info[2]) && $info[3] == 1 ? "file" : "special";
    push @names, [encode_base64($name, ""), $kind];
  }
  print encode_json(\@names);
} elsif ($action eq "read") {
  my ($fh, @info) = regular($path, 0);
  my $limit = $request->{max};
  if ($info[7] > $limit) {
    print encode_json({ size => $info[7] });
  } else {
    my $bytes = read_bytes($fh, $limit);
    my %result = (size => length($bytes), executable => !!($info[2] & 0111));
    $result{data} = encode_base64($bytes, "") if length($bytes) <= $limit;
    print encode_json(\%result);
  }
} elsif ($action eq "write" || $action eq "import") {
  my $temp = encode("UTF-8", $request->{temp});
  my $content = decode_base64($request->{data});
  ensure_parents($path, encode("UTF-8", $request->{root})) if defined $request->{root};
  my ($existing, @previous) = regular($path, 1);
  if ($action eq "import" && $existing) {
    die "设备文件已经存在且内容不同\n" if read_bytes($existing, length($content)) ne $content;
    exit 0;
  }
  my $mode = $request->{mode};
  $mode |= $previous[2] & 0100 if $existing;
  sysopen(my $fh, $temp, O_WRONLY | O_CREAT | O_EXCL | $no_symlinks, $mode)
    or die "无法创建临时文件：$!\n";
  my $ok = eval {
    print {$fh} $content or die "无法写入临时文件：$!\n";
    close($fh) or die "无法写完临时文件：$!\n";
    if ($action eq "import") {
      if (!link($temp, $path)) {
        die "无法保存设备文件：$!\n" unless $! == EEXIST;
        my ($winner) = regular($path, 0);
        die "设备文件已经存在且内容不同\n" if read_bytes($winner, length($content)) ne $content;
      }
      unlink($temp) or die "无法移除设备临时文件：$!\n";
    } else {
      rename($temp, $path) or die "无法替换文件：$!\n";
    }
    1;
  };
  if (!$ok) {
    my $error = $@;
    unlink($temp);
    die $error;
  }
} else {
  die "不支持的工作区文件操作\n";
}
`;
