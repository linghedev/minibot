/** 固定的 Python 文档操作。JSON 只包含文件位置和预定义的编辑数据，脚本随 runner 一起打包。 */

/** 每次启动只读一份请求。库版本独立验证，库异常不把文档内容或系统路径写到结果。 */
export const officePythonScript = String.raw`
import bisect
import datetime
import importlib
import importlib.metadata
import json
import math
import re
import sys


PACKAGES = {
    'docx': ('python-docx', '1.2.0', 'docx'),
    'xlsx': ('openpyxl', '3.1.5', 'openpyxl'),
    'pptx': ('python-pptx', '1.0.2', 'pptx'),
}

# 单元格只接受 JSON 标量，避免 openpyxl 载入环境中可选的 NumPy。
sys.modules['numpy'] = None


class OfficeError(Exception):
    pass


def library(fmt):
    package, version, module = PACKAGES[fmt]
    try:
        if importlib.metadata.version(package) == version:
            return importlib.import_module(module)
    except Exception:
        pass
    raise OfficeError('python-unavailable')


class TextBudget:
    def __init__(self):
        self.remaining = 12000
        self.truncated = False

    def take(self, value, per_item=1600):
        limit = min(self.remaining, per_item)
        if len(value) > limit:
            self.truncated = True
            value = value[:limit]
        self.remaining -= len(value)
        return value


def selection(request):
    start = request.get('offset', 1)
    return start, start - 1, request.get('limit', 20)


def paragraphs(document):
    from docx.oxml.ns import qn
    from docx.text.paragraph import Paragraph

    for element in document.element.body.iter(qn('w:p')):
        yield Paragraph(element, document)


def editable_runs(paragraph):
    from docx.oxml.ns import qn
    from docx.text.run import Run

    safe = {qn('w:' + tag) for tag in ('rPr', 't', 'tab', 'cr', 'br', 'noBreakHyphen')}
    group = []
    for item in paragraph.iter_inner_content():
        # 超链接和图片把可替换的文本分开，保留链接归属和非文本内容。
        if isinstance(item, Run) and all(child.tag in safe and child.get(qn('w:type')) is None for child in item._r):
            if item.text:
                group.append(item)
        else:
            if group:
                yield group
                group = []
            if not isinstance(item, Run) and all(all(child.tag in safe for child in run._r) for run in item.runs):
                yield [run for run in item.runs if run.text]
    if group:
        yield group


def replace_text(document, find, replacement):
    pattern = re.compile(re.escape(find))
    replacements = 0
    for paragraph in paragraphs(document):
        for group in editable_runs(paragraph):
            value = ''.join(run.text for run in group)
            count = value.count(find)
            if not count:
                continue
            replacements += count
            if replacements > 1000 or len(value) + count * (len(replacement) - len(find)) > 128000:
                raise OfficeError('too-many-replacements')
            ends = []
            length = 0
            for run in group:
                length += len(run.text)
                ends.append(length)
            # 从末尾开始改，前面的匹配位置仍可用原始文本的下标计算。
            for match in reversed(list(pattern.finditer(value))):
                first = bisect.bisect_right(ends, match.start())
                last = bisect.bisect_left(ends, match.end())
                begin = match.start() - (ends[first - 1] if first else 0)
                end = match.end() - (ends[last - 1] if last else 0)
                suffix = group[last].text[end:]
                if first != last:
                    group[last].text = suffix
                    for run in group[first + 1:last]:
                        run.text = ''
                    suffix = ''
                group[first].text = group[first].text[:begin] + replacement + suffix
    if not replacements:
        raise OfficeError('find-missing')


def docx(document, request):
    if request['op'] == 'read':
        offset, start, limit = selection(request)
        budget = TextBudget()
        result = []
        total = 0
        for total, paragraph in enumerate(paragraphs(document), 1):
            if start < total <= start + limit:
                result.append({'paragraph': total, 'text': budget.take(paragraph.text)})
        return dict(format='docx', total=total, offset=offset, paragraphs=result, truncated=budget.truncated)
    for change in request['changes']:
        if change['kind'] == 'appendParagraph':
            document.add_paragraph(change['text'])
        else:
            replace_text(document, change['find'], change['text'])
    document.save(request['output'])


def sheet_at(book, name):
    if name is None:
        return book.worksheets[0]
    for sheet in book.worksheets:
        if sheet.title == name:
            return sheet
    raise OfficeError('sheet-missing')


def cell_value(value, budget):
    if isinstance(value, str):
        return budget.take(value, 600)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, datetime.timedelta):
        return str(value)
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    return value


def xlsx(book, request):
    from openpyxl.utils.cell import get_column_letter, range_boundaries

    if request['op'] == 'read':
        budget = TextBudget()
        sheet = sheet_at(book, request.get('sheet'))
        area = request.get('range', 'A1:H20').upper()
        left, top, right, bottom = range_boundaries(area)
        values = []
        # 工作表维度由外部文件声明。按请求范围读，避免错误的维度遮掉实际数据。
        sheet.reset_dimensions()
        for row, cells in enumerate(sheet.iter_rows(min_row=top, min_col=left, max_row=bottom, max_col=right), top):
            for column, cell in enumerate(cells, left):
                value = cell.value
                if value is None:
                    continue
                entry = {'cell': get_column_letter(column) + str(row)}
                if cell.data_type == 'f':
                    entry['formula'] = budget.take(value if isinstance(value, str) else (getattr(value, 'text', None) or ''), 2048)
                else:
                    entry['value'] = cell_value(value, budget)
                values.append(entry)
        return dict(format='xlsx', sheets=book.sheetnames[:100], sheet=sheet.title, range=area,
                    cached=request.get('cached', False), cells=values, truncated=budget.truncated or len(book.sheetnames) > 100)
    for change in request['changes']:
        name = change['sheet']
        if change['kind'] == 'addSheet':
            if any(current.casefold() == name.casefold() for current in book.sheetnames):
                raise OfficeError('sheet-exists')
            book.create_sheet(name)
            continue
        cell = sheet_at(book, name)[change['cell'].upper()]
        if 'formula' in change:
            cell.value = change['formula']
        else:
            value = change['value']
            cell.value = value
            if isinstance(value, str):
                cell.data_type = 's'
    book.save(request['output'])


def slide_text(shapes, budget, items):
    for shape in shapes:
        if len(items) >= 50:
            budget.truncated = True
            break
        if shape.has_text_frame and shape.text:
            items.append(budget.take(shape.text))
        elif shape.has_table:
            for cell in shape.table.iter_cells():
                if len(items) >= 50:
                    budget.truncated = True
                    break
                if not cell.is_spanned and cell.text:
                    items.append(budget.take(cell.text))
        elif hasattr(shape, 'shapes'):
            slide_text(shape.shapes, budget, items)


def set_slide(presentation, slide, change):
    from pptx.enum.shapes import PP_PLACEHOLDER

    title = slide.shapes.title
    if title is None:
        title = next((shape for shape in slide.shapes if shape.has_text_frame and
                      shape.name == 'Minibot Title'), None)
    if 'title' in change:
        if title is None:
            title = slide.shapes.add_textbox(presentation.slide_width // 12, presentation.slide_height // 12,
                presentation.slide_width * 5 // 6, presentation.slide_height // 6)
            title.name = 'Minibot Title'
        title.text = change['title']
    if 'text' in change:
        body_types = {PP_PLACEHOLDER.BODY, PP_PLACEHOLDER.OBJECT, PP_PLACEHOLDER.SUBTITLE}
        body = next((shape for shape in slide.placeholders if shape.has_text_frame and
                     shape.placeholder_format.type in body_types), None)
        if body is None:
            body = next((shape for shape in slide.shapes if shape.has_text_frame and
                         shape.name == 'Minibot Body'), None)
        if body is None:
            body = slide.shapes.add_textbox(presentation.slide_width // 12, presentation.slide_height // 3,
                presentation.slide_width * 5 // 6, presentation.slide_height // 2)
            body.name = 'Minibot Body'
        body.text = change['text']


def pptx(presentation, request):
    slides = presentation.slides
    if request['op'] == 'read':
        offset, start, limit = selection(request)
        budget = TextBudget()
        result = []
        for index in range(start, min(start + limit, len(slides))):
            items = []
            slide_text(slides[index].shapes, budget, items)
            result.append({'slide': index + 1, 'text': items})
        return dict(format='pptx', total=len(slides), offset=offset, slides=result, truncated=budget.truncated)
    for change in request['changes']:
        if change['kind'] == 'addSlide':
            from pptx.enum.shapes import PP_PLACEHOLDER

            layouts = presentation.slide_layouts
            layout = next((item for item in layouts if any(shape.placeholder_format.type == PP_PLACEHOLDER.OBJECT
                          for shape in item.placeholders)), layouts[0])
            slide = slides.add_slide(layout)
        elif change['slide'] <= len(slides):
            slide = slides[change['slide'] - 1]
        else:
            raise OfficeError('slide-missing')
        set_slide(presentation, slide, change)
    presentation.save(request['output'])


def main(request):
    if request['op'] == 'formats':
        formats = []
        for fmt in PACKAGES:
            try:
                library(fmt)
                formats.append(fmt)
            except OfficeError:
                continue
        return formats
    fmt = request['format']
    module = library(fmt)
    source = request.get('input')
    if fmt == 'docx':
        return docx(module.Document(source), request)
    if fmt == 'pptx':
        return pptx(module.Presentation(source), request)
    reading = request['op'] == 'read'
    book = module.load_workbook(source, read_only=reading, data_only=request.get('cached', False),
                                keep_links=False) if source else module.Workbook()
    try:
        return xlsx(book, request)
    finally:
        book.close()


try:
    result = {'data': main(json.load(sys.stdin))}
except OfficeError as error:
    result = {'error': error.args[0]}
except Exception:
    result = {'error': 'document-failed'}
sys.stdout.write(json.dumps(result, ensure_ascii=True, allow_nan=False, separators=(',', ':')))
`;
