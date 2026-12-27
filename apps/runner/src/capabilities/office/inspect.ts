/** 固定的 OOXML 检查程序由系统 Perl 执行。ZIP 的目录和本地记录必须一致，XML 由系统 Expat 解析。 */

/** 两个 Office 引擎共用的归档上限，单位为条目和字节。 */
export const officeArchiveLimits = { entries: 2048, expandedBytes: 64 * 1024 * 1024 };

/** 只输出固定的检查结果。文档内容、文件名和解析器诊断不进入工具结果。 */
export const officeInspector = String.raw`
use strict;
use warnings;
use Config;
BEGIN {
  my ($major, $minor) = split /\./, sprintf('%vd', $^V);
  my $extras = "/System/Library/Perl/Extras/$major.$minor";
  @INC = grep { m{^/System/Library/Perl/} } @INC;
  unshift @INC, "$extras/$Config{archname}", $extras;
}
use Compress::Raw::Zlib qw(crc32 MAX_WBITS Z_OK Z_STREAM_END Z_BUF_ERROR);
use Encode qw(decode FB_CROAK);
use XML::Parser;

my ($path, $format, $max_bytes, $max_entries, $max_expanded) = @ARGV;
if (!defined $path) { print 'ok'; exit; }
my %mains = (docx => 'word/document.xml', xlsx => 'xl/workbook.xml', pptx => 'ppt/presentation.xml');
my %media = (docx => 'wordprocessingml.document', xlsx => 'spreadsheetml.sheet', pptx => 'presentationml.presentation');
my %roots = (docx => 'document', xlsx => 'workbook', pptx => 'presentation');
my %parts;
my $main_type = 0;
my $main_relation = 0;
my $elements = 0;
my $active = qr/macroenabled|macrosheet|vba(?:project|signature|data)|activex|oleobject|externallink|querytable|webextension|(?:^|\/)(?:embeddings|connections|attachedtemplate|controls?|externalreferences?|afchunk|altchunk|scripts?|package)(?:[.\/]|$)/i;
my $printer = qr/\A(?:word|xl|ppt)\/printerSettings\/printerSettings[0-9]{1,5}\.bin\z/;
my %functions = map { $_ => 1 } qw(
  ABS AND AVERAGE AVERAGEIF AVERAGEIFS CEILING CEILING.MATH CHAR CHOOSE CLEAN CODE COLUMN COLUMNS
  CONCAT CONCATENATE COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS DATE DATEDIF DATEVALUE DAY DAYS
  EDATE EOMONTH EXACT FALSE FIND FLOOR FLOOR.MATH HLOOKUP HOUR IF IFERROR IFNA IFS INDEX INT
  ISBLANK ISERR ISERROR ISEVEN ISLOGICAL ISNA ISNONTEXT ISNUMBER ISODD ISTEXT LARGE LEFT LEN LN LOG
  LOG10 LOOKUP LOWER MATCH MAX MAXIFS MEDIAN MID MIN MINIFS MINUTE MOD MONTH MROUND N NA NOT NOW
  OR PI POWER PRODUCT PROPER RANK RANK.EQ REPLACE RIGHT ROUND ROUNDDOWN ROUNDUP ROW ROWS SEARCH
  SECOND SIGN SMALL SQRT STDEV STDEV.P STDEV.S SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT
  SWITCH TEXT TEXTJOIN TIME TIMEVALUE TODAY TRIM TRUE TRUNC UPPER VALUE VAR VAR.P VAR.S VLOOKUP
  WEEKDAY WEEKNUM XLOOKUP XMATCH XOR YEAR
);

sub extra {
  my ($bytes) = @_;
  while (length $bytes) {
    die "archive\n" if length($bytes) < 4;
    my ($type, $size) = unpack('vv', substr($bytes, 0, 4, ''));
    die "archive\n" if $size > length($bytes) || !grep { $type == $_ } (0x000a, 0x5455, 0x7875);
    substr($bytes, 0, $size, '');
  }
}

sub directory {
  my ($zip) = @_;
  my $end = rindex($zip, "PK\x05\x06");
  die "archive\n" if $end < 0 || $end + 22 != length($zip);
  my ($disk, $central_disk, $on_disk, $count, $length, $start, $comment) =
    unpack('v4V2v', substr($zip, $end + 4, 18));
  die "archive\n" if $disk || $central_disk || $comment || $on_disk != $count || $start + $length != $end;
  die "size\n" if !$count || $count > $max_entries;
  my @entries;
  my $expanded = 0;
  my %names;
  my $pos = $start;
  for (1..$count) {
    die "archive\n" if $pos + 46 > $end || substr($zip, $pos, 4) ne "PK\x01\x02";
    my (undef, undef, $flags, $method, undef, undef, $crc, $packed, $size,
      $name_length, $extra_length, $comment_length, $entry_disk, undef, $attributes, $local) =
      unpack('v6V3v5V2', substr($zip, $pos + 4, 42));
    $pos += 46;
    die "archive\n" if !$name_length || $name_length > 300 || $pos + $name_length + $extra_length + $comment_length > $end;
    my $raw = substr($zip, $pos, $name_length);
    extra(substr($zip, $pos + $name_length, $extra_length));
    $pos += $name_length + $extra_length + $comment_length;
    my $name = decode('UTF-8', $raw, FB_CROAK | Encode::LEAVE_SRC());
    my $is_dir = $name =~ s{/$}{};
    my $type = ($attributes >> 16) & 0170000;
    die "archive\n" if $entry_disk || ($flags & ~0x080e) || ($method != 0 && $method != 8) ||
      ($type && $type != ($is_dir ? 0040000 : 0100000)) ||
      $name =~ m{[\\:%?#\p{Cc}\p{Cf}]} || $name =~ m{(?:^|/)(?:\.{0,2})(?:/|$)} || $names{lc($name)}++;
    die "dangerous\n" if $name =~ $active;
    die "unsupported\n" unless $is_dir || $name =~ /\.(?:xml|rels|vml|png|jpe?g)\z/i || $name =~ $printer;
    $expanded += $size;
    die "size\n" if ($is_dir && $size) || ($name =~ $printer && $size > 64 * 1024) ||
      $size > 16 * 1024 * 1024 || $expanded > $max_expanded ||
      ($size > 1024 * 1024 && $size > 200 * $packed);
    $parts{$name} = 1 unless $is_dir;
    push @entries, [$local, $name, $raw, $flags, $method, $crc, $packed, $size, $is_dir];
  }
  die "archive\n" if $pos != $end || !($parts{'[Content_Types].xml'} && $parts{'_rels/.rels'} && $parts{$mains{$format}});
  return ($start, sort { $a->[0] <=> $b->[0] } @entries);
}

sub unpack_part {
  my ($zip, $entry, $limit) = @_;
  my ($local, undef, $name, $flags, $method, $crc, $packed, $size) = @$entry;
  die "archive\n" if $local + 30 > $limit || substr($zip, $local, 4) ne "PK\x03\x04";
  my (undef, $local_flags, $local_method, undef, undef, $local_crc, $local_packed,
    $local_size, $name_length, $extra_length) = unpack('v5V3v2', substr($zip, $local + 4, 26));
  my $at = $local + 30 + $name_length + $extra_length;
  my $end = $at + $packed;
  die "archive\n" if $end > $limit || $flags != $local_flags || $method != $local_method ||
    substr($zip, $local + 30, $name_length) ne $name;
  extra(substr($zip, $local + 30 + $name_length, $extra_length));
  if ($flags & 8) {
    $end += 4 if $limit - $end == 16 && substr($zip, $end, 4) eq "PK\x07\x08";
    die "archive\n" if $limit - $end != 12 || substr($zip, $end, 12) ne pack('VVV', $crc, $packed, $size) ||
      ($local_crc && $local_crc != $crc) || ($local_packed && $local_packed != $packed) || ($local_size && $local_size != $size);
  } else {
    die "archive\n" if $end != $limit || $crc != $local_crc || $packed != $local_packed || $size != $local_size;
  }
  my $data = substr($zip, $at, $packed);
  my $out = '';
  if ($method == 0) {
    $out = $data;
  } else {
    my ($inflate, $status) = Compress::Raw::Zlib::Inflate->new(-WindowBits => -MAX_WBITS, -LimitOutput => 1);
    die "archive\n" if $status != Z_OK;
    do {
      $status = $inflate->inflate($data, my $chunk);
      die "size\n" if length($out) + length($chunk) > $size;
      $out .= $chunk;
      die "archive\n" if !$chunk && $status != Z_STREAM_END;
    } while ($status == Z_OK || $status == Z_BUF_ERROR);
    die "archive\n" if $status != Z_STREAM_END || length($data);
  }
  die "archive\n" if length($out) != $size || crc32($out) != $crc;
  return $out;
}

sub target {
  my ($from, $to) = @_;
  die "dangerous\n" if !defined($to) || !$to || $to =~ m{[\\:%?#\p{Cc}\p{Cf}]} || $to =~ m{^//};
  my ($parent) = $from =~ m{\A(?:(.+)/)?_rels/[^/]*\.rels\z};
  my @stack = $to =~ s{^/}{} ? () : split('/', $parent // '');
  for my $part (split('/', $to, -1)) {
    if ($part eq '..') {
      die "dangerous\n" unless @stack;
      pop @stack;
    } else {
      die "archive\n" if !$part || $part eq '.';
      push @stack, $part;
    }
  }
  my $name = join('/', @stack);
  die "archive\n" unless $parts{$name};
  return $name;
}

sub formula {
  my ($text) = @_;
  die "size\n" if length($text) > 2048;
  $text =~ s/"(?:[^"]|"")*"/0/g;
  $text =~ s{'((?:[^']|'')*)'}{
    die "dangerous\n" if $1 =~ m{[\[\]|\\:/]}; 'SHEET';
  }ge;
  die "dangerous\n" if $text =~ /["'\[\]|\\]/ || $text =~ m{//};
  while ($text =~ /([\w.]+)\s*\(/g) {
    my $name = uc($1);
    $name =~ s/^_XLFN\.//;
    die "dangerous\n" unless $functions{$name};
  }
}

sub xml_part {
  my ($part, $bytes) = @_;
  my $depth = 0;
  my $formula_depth = 0;
  my $formula = '';
  my $rels = $part =~ /\.rels\z/i;
  my $types = $part eq '[Content_Types].xml';
  my $root = $types ? 'Types' : $rels ? 'Relationships' : $part eq $mains{$format} ? $roots{$format} : '';
  my $opc = $rels ? 'relationships' : $types ? 'content-types' : '';
  XML::Parser->new(Namespaces => 1, ParseParamEnt => 0, Handlers => {
    Doctype => sub { die "dangerous\n"; },
    ExternEnt => sub { die "dangerous\n"; },
    Proc => sub { die "dangerous\n"; },
    Start => sub {
      my ($parser, $tag, @pairs) = @_;
      my %attr = @pairs;
      die "size\n" if ++$depth > 96 || ++$elements > 250_000 || @pairs > 256;
      die "archive\n" if ($rels || $types) && @pairs != 2 * keys(%attr);
      die "archive\n" if $depth == 1 && $root && $tag ne $root;
      my $namespace = $parser->namespace($tag) // '';
      if ($opc) {
        die "archive\n" if $namespace ne "http://schemas.openxmlformats.org/package/2006/$opc" || $depth > 2;
        for (my $i = 0; $i < @pairs; $i += 2) {
          die "archive\n" if $parser->namespace($pairs[$i]);
        }
      }
      die "dangerous\n" if $tag =~ /\A(?:instrText|delInstrText|fldSimple|fldChar|altChunk|subDoc|oleObj|object|control|externalReferences?|ddeLink|oleLink|webPublishItem|embeddedFontLst|script)\z/i ||
        $namespace eq 'http://www.w3.org/2001/XInclude' ||
        ($attr{action} // '') =~ /ppaction:\/\/(?:macro|program|ole|hlinkfile)/i;
      for my $link (qw(src href lowsrc)) {
        die "dangerous\n" if ($attr{$link} // '') =~ /\A[^#]/;
      }
      if ($types && ($tag eq 'Override' || $tag eq 'Default')) {
        my $type = $attr{ContentType} // '';
        die "dangerous\n" if $type =~ $active;
        $main_type++ if ($attr{PartName} // '') eq '/' . $mains{$format} &&
          $type eq 'application/vnd.openxmlformats-officedocument.' . $media{$format} . '.main+xml';
      }
      if ($rels && $tag eq 'Relationship') {
        my $type = $attr{Type} // '';
        my ($kind) = $type =~ m{([^/]+)\z};
        die "dangerous\n" if (defined($attr{TargetMode}) && $attr{TargetMode} ne 'Internal') || ($kind // '') =~ $active;
        my $ref = target($part, $attr{Target});
        die "dangerous\n" if $ref =~ $printer && ($kind // '') ne 'printerSettings';
        if ($part eq '_rels/.rels' && $type =~ m{/officeDocument\z}) {
          die "archive\n" if $ref ne $mains{$format};
          $main_relation++;
        }
      }
      die "archive\n" if $formula_depth;
      if ($format eq 'xlsx' && $tag =~ /\A(?:f|formula[12]?|definedName|calculatedColumnFormula|totalsRowFormula)\z/i) {
        $formula_depth = $depth;
        $formula = '';
      }
    },
    Char => sub {
      return unless $formula_depth;
      $formula .= $_[1];
      die "size\n" if length($formula) > 2048;
    },
    End => sub {
      if ($formula_depth == $depth) {
        formula($formula);
        $formula_depth = 0;
      }
      $depth--;
    },
  })->parse($bytes);
}

sub raster {
  my ($part, $data) = @_;
  my ($width, $height);
  if ($part =~ /\.png\z/i) {
    die "archive\n" if length($data) < 33 || substr($data, 0, 16) ne "\x89PNG\x0d\x0a\x1a\x0a\0\0\0\x0dIHDR";
    ($width, $height) = unpack('NN', substr($data, 16, 8));
  } else {
    die "archive\n" if substr($data, 0, 2) ne "\xff\xd8";
    my $pos = 2;
    while ($pos + 9 <= length($data) && substr($data, $pos++, 1) eq "\xff") {
      next if substr($data, $pos, 1) eq "\xff";
      my $type = ord(substr($data, $pos++, 1));
      my $size = unpack('n', substr($data, $pos, 2));
      last if $type == 0xda || $type == 0xd9 || $size < 2 || $pos + $size > length($data);
      if ($type >= 0xc0 && $type <= 0xcf && $type != 0xc4 && $type != 0xc8 && $type != 0xcc) {
        die "archive\n" if $size < 8;
        ($height, $width) = unpack('nn', substr($data, $pos + 3, 4));
        last;
      }
      $pos += $size;
    }
  }
  die "size\n" unless $width && $height && $width <= 8192 && $height <= 8192 && $width * $height <= 16_777_216;
}

my $status = eval {
  open(my $file, '<:raw', $path) or die "archive\n";
  die "size\n" if -s $file > $max_bytes;
  local $/;
  my $zip = <$file> // '';
  my ($central, @entries) = directory($zip);
  die "archive\n" if $entries[0]->[0] != 0;
  for my $i (0..$#entries) {
    my ($at, $part, $raw, $flags, $method, $crc, $packed, $size, $is_dir) = @{$entries[$i]};
    my $bytes = unpack_part($zip, $entries[$i], $i < $#entries ? $entries[$i + 1]->[0] : $central);
    next if $is_dir || $part =~ $printer;
    if ($part =~ /\.(?:png|jpe?g)\z/i) { raster($part, $bytes); }
    else { xml_part($part, $bytes); }
  }
  die "archive\n" unless $main_type == 1 && $main_relation == 1;
  'ok';
};
print $status // ($@ =~ /\A(archive|dangerous|size|unsupported)\n\z/ ? $1 : 'archive');
`;
