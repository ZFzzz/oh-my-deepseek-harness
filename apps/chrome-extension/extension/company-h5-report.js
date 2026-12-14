import { unzipSync, zipSync } from './third-party/fflate.js'
import { safeURL, scrub } from './evidence.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = 'http://schemas.openxmlformats.org/package/2006/relationships'
const fileNames = ['性能测试报告', '技术测试报告', '用户验收报告']
const exportNames = ['performance-test-report', 'technical-test-report', 'user-acceptance-report']
const signatures = ['系统测试总结', '测试基本信息', '验收环境描述']
const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const reportFont = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial Unicode MS"/><w:lang w:eastAsia="zh-CN"/>'
const paragraph = (value, props = '', run = '') => `<w:p><w:pPr>${props}</w:pPr><w:r><w:rPr>${reportFont}${run}</w:rPr><w:t xml:space="preserve">${xml(value)}</w:t></w:r></w:p>`
const heading = (value, level = 0) => paragraph(value,
  `<w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level}"/>`,
  `<w:b/><w:sz w:val="${level === 0 ? 30 : 24}"/><w:szCs w:val="${level === 0 ? 30 : 24}"/>`)
const small = value => paragraph(value, '', '<w:sz w:val="20"/><w:szCs w:val="20"/>')
const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'

function table(labels, rows) {
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(side => `<w:${side} w:val="single" w:sz="4" w:color="D9D9D9"/>`).join('')
  const line = (values, head) => `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${values.map(value =>
    `<w:tc><w:tcPr><w:vAlign w:val="center"/>${head ? '<w:shd w:fill="E7E7E7"/>' : ''}</w:tcPr>${small(value)}</w:tc>`).join('')}</w:tr>`
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>${line(labels, true)}${rows.map(row => line(row, false)).join('')}</w:tbl>`
}

/** Load the three local Word templates and limit inflation to the parts used by the exporter. */
export async function loadCompanyTemplates(files) {
  const templates = []
  for (let index = 0; index < fileNames.length; index++) {
    const file = files.find(item => item.name === `${fileNames[index]}-模板.docx`)
    if (!file || file.size > 20_000_000) throw new Error('companyTemplatesInvalid')
    const parts = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: entry => ['word/document.xml', 'word/styles.xml', 'word/theme/theme1.xml'].includes(entry.name) && entry.originalSize < 2_000_000,
    })
    const body = decoder.decode(parts['word/document.xml'])
    const styles = parts['word/styles.xml']
    if (!styles?.length || !body.replace(/<[^>]+>|\s/g, '').includes(signatures[index])) throw new Error('companyTemplatesInvalid')
    const pageFormat = (body.match(/<w:sectPr(?:\s[^>]*)?>[\s\S]*?<\/w:sectPr>/g)?.at(-1) ?? '')
    const page = [...pageFormat.matchAll(/<w:(pgSz|pgMar)\b([^<>]*?)\/>/g)]
      .map(([, tag, attrs]) => {
        const valid = [...attrs.matchAll(/ w:(w|h|orient|top|right|bottom|left|header|footer|gutter)="(-?\d{1,5}|landscape|portrait)"/g)]
        return `<w:${tag}${valid.map(([, key, value]) => ` w:${key}="${value}"`).join('')}/>`
      }).join('')
    templates.push({ styles, theme: parts['word/theme/theme1.xml'], page })
  }
  return templates
}

const stepLabels = {
  passed: '可见文字符合预期', clicked: '已操作，未设置断言', expectation: '断言不通过', missing: '未找到控件',
  ambiguous: '控件不唯一', blocked: '控件不可操作', 'too-many': '可选控件过多', interrupted: '中断',
}
const pending = '待确认'
const notRun = '未执行'
const duration = value => Number.isFinite(value) && value > 0 ? `${Math.round(value)} ms` : '未采集'
const fallback = value => scrub(value?.trim()) || pending
const stepName = step => scrub(step.button)
const outcome = step => stepLabels[step.outcome] ?? pending

function requestRows(steps, offset) {
  return steps.flatMap((step, index) => step.requests.map(request => [
    offset + index + 1, request.method, scrub(safeURL(request.url)), request.status ?? '未返回',
    Number.isFinite(request.ms) ? `${request.ms} ms` : '未完成', scrub(request.failure) || '—',
  ]))
}

function requestTable(steps, offset = 0) {
  const rows = requestRows(steps, offset)
  return rows.length ? table(['步骤', '方法', '路径', 'HTTP', '浏览器耗时', '异常'], rows) : paragraph('本次步骤期间未观测到 Fetch 或 XHR 请求。')
}

function screenshot(id, width, height) {
  const scale = Math.min(4200000 / width, 5000000 / height)
  const size = `cx="${Math.round(width * scale)}" cy="${Math.round(height * scale)}"`
  return `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<wp:extent ${size}/><wp:docPr id="${id}" name="运行截图 ${id}"/>
<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="运行截图 ${id}"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="rIdImage${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
}

function stepEvidence(steps, images, includeRequests = false) {
  return steps.map((step, index) => {
    const image = images[index]
    const expected = step.expectation ? `预期文字 ${scrub(step.expectation)}。` : '未设置可见文字断言。'
    return [
      heading(`${index + 1} ${stepName(step)}`, 1), paragraph(expected),
      paragraph(`测试结果 ${outcome(step)}。${step.truncated ? '该步骤的请求记录达到上限。' : ''}`,
        image ? '<w:keepNext/>' : ''),
      image ? screenshot(index + 1, image.width, image.height) : small('本步骤无可用截图。'),
      includeRequests ? requestTable([step], index) : '',
    ].join('')
  }).join('')
}

function sections(items) {
  return items.map(([title, content], index) => heading(`${index + 1} ${title}`) + content).join('')
}

function reportSections(run, performance, meta, images) {
  const steps = run.steps
  const checked = steps.filter(step => step.outcome === 'passed').length
  const abnormal = steps.filter(step => !['passed', 'clicked'].includes(step.outcome))
  const ending = {
    done: '运行结束', failed: '用例失败后停止', stopped: '用户停止', changed: '页面切换后停止',
    detached: '调试连接中断', debugger: '调试连接建立失败', access: '页面访问失败',
    'click-unknown': '操作结果待核实',
  }
  const summary = `${ending[run.end] ?? '运行异常'}。计划 ${run.total} 步，已记录 ${steps.length} 步，可见文字断言通过 ${checked} 步，未记录 ${run.total - steps.length} 步。`
  const requests = requestTable(steps)
  const evidence = stepEvidence(steps, images)
  const timing = table(['指标', '浏览器实测'], ['TTFB', 'FCP', 'DOM 就绪', '页面加载']
    .map((name, index) => [name, duration(performance?.timing?.[index])]))
  const resources = (performance?.slowest ?? []).filter(row => safeURL(row.url))
  const resourceTiming = resources.length ? table(['较慢资源', '浏览器耗时'], resources.slice(0, 8)
    .map(row => [scrub(safeURL(row.url)), duration(row.milliseconds)])) : ''
  const failedRequests = steps.flatMap(step => step.requests).filter(request => request.status >= 400 || request.failure).length
  const issues = paragraph(abnormal.length ? abnormal.map(step => `${stepName(step)}（${outcome(step)}）`).join('；')
    : '已记录步骤未发现交互中断或文字断言失败。')
    + paragraph(`共记录 ${failedRequests} 条 HTTP 4xx、5xx 或网络失败。请结合用例预期复核。`)
  const browserScope = paragraph('数据来自 Chrome 当前文档的一次观测，耗时为浏览器侧测量。并发、TPS、后端资源和稳定性未执行。')
  const base = paragraph(`页面 ${scrub(safeURL(run.url))}`) + paragraph(`环境 ${meta.environment}`)
  return [
    [
      ['测试项目信息', base + paragraph(`需求编号 ${meta.id}`)], ['测试完成情况', paragraph(summary)],
      ['系统测试总结', timing + browserScope], ['测试执行统计', requests + resourceTiming + stepEvidence(steps.slice(0, 1), images)],
      ['系统缺陷分析', issues], ['发现风险分析', paragraph('跨域资源或较晚开始的请求可能不在本次观测范围内。')],
      ['后续测试计划', paragraph('并发、容量和稳定性结论待独立压测。')],
    ],
    [
      ['测试基本信息', base + paragraph(`浏览器观测时间 ${run.startedAt}（UTC）`)],
      ['测试功能列表', table(['序号', '功能项', '实际结果'], steps.map((step, index) => [index + 1, stepName(step), outcome(step)]))],
      ['性能测试', timing + browserScope], ['安全测试', paragraph(notRun)],
      ['功能测试记录', stepEvidence(steps, images, true)], ['性能测试记录', paragraph(summary) + browserScope],
      ['安全测试记录', paragraph(notRun)], ['测试遗留问题及风险分析', issues],
      ['总体测试结论', paragraph(`${summary} 待测试负责人复核。`)],
    ],
    [
      ['用户验收测试时间', paragraph(`自动化记录 ${run.startedAt}（UTC）`)], ['用户验收测试人员及职责', paragraph(pending)],
      ['验收环境描述', base], ['验收功能描述', paragraph(summary)],
      ['用户验收用例', evidence], ['测试问题记录', issues], ['测试遗留问题清单', paragraph(pending)],
      ['评估结果', paragraph('浏览器自动化结果供业务方确认，最终验收及签字待业务方完成。')],
    ],
  ]
}

function docx(template, title, meta, body, images) {
  const imageRels = images.map((image, index) => image ? `<Relationship Id="rIdImage${index + 1}" Type="${r}/image" Target="media/step-${index + 1}.jpg"/>` : '').join('')
  const theme = template.theme ? `<Relationship Id="rIdTheme" Type="${r}/theme" Target="theme/theme1.xml"/>` : ''
  const partTypes = `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
${theme ? '<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' : ''}`
  const cover = [
    paragraph(title, '<w:spacing w:before="1200" w:after="320"/><w:jc w:val="center"/>', '<w:b/><w:sz w:val="44"/>'),
    paragraph(meta.project, '<w:jc w:val="center"/>'),
    paragraph(`需求编号 ${meta.id}    环境 ${meta.environment}`, '<w:jc w:val="center"/>'),
    paragraph('自动化测试初稿', '<w:jc w:val="center"/>'),
    pageBreak,
  ].join('')
  const entries = {
    '[Content_Types].xml': encoder.encode(`${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${partTypes}</Types>`),
    '_rels/.rels': encoder.encode(`${header}<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${r}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/_rels/document.xml.rels': encoder.encode(`${header}<Relationships xmlns="${rels}"><Relationship Id="rIdStyles" Type="${r}/styles" Target="styles.xml"/>${theme}${imageRels}</Relationships>`),
    'word/document.xml': encoder.encode(`${header}<w:document xmlns:w="${w}" xmlns:r="${r}"><w:body>${cover}${body}<w:sectPr>${template.page}</w:sectPr></w:body></w:document>`),
    'word/styles.xml': template.styles,
  }
  if (template.theme) entries['word/theme/theme1.xml'] = template.theme
  images.forEach((image, index) => { if (image) entries[`word/media/step-${index + 1}.jpg`] = image.bytes })
  return zipSync(entries, { level: 0 })
}

/** Generate three Word drafts and their source screenshot and measurement evidence without an external request. */
export async function companyReportBundle({ templates, run, performance, project, id, environment }) {
  const meta = { project: fallback(project), id: fallback(id), environment: fallback(environment) }
  const imageFailures = {}
  const images = await Promise.all(run.steps.map(async (step, index) => {
    if (!step.image) return undefined
    try {
      const bytes = Uint8Array.from(atob(step.image), char => char.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
      const image = { bytes, width: bitmap.width, height: bitmap.height }
      bitmap.close()
      return image
    } catch (error) {
      imageFailures[index + 1] = '截图无法解码'
      console.debug('Nous·Quest report screenshot:', error.name)
      return undefined
    }
  }))
  const entries = {}
  const content = reportSections(run, performance, meta, images)
  for (const [index, name] of fileNames.entries()) entries[`${exportNames[index]}.docx`] = docx(templates[index], name, meta, sections(content[index]), index === 0 ? images.slice(0, 1) : images)
  const evidence = {
    project: meta,
    ...run,
    url: scrub(safeURL(run.url)),
    performance: performance && { ...performance, url: scrub(safeURL(performance.url)), slowest: performance.slowest.map(row => ({ ...row, url: scrub(safeURL(row.url)) })) },
    steps: run.steps.map(({ image, ...step }, index) => ({
      ...step, button: stepName(step), expectation: step.expectation && scrub(step.expectation),
      screenshot: images[index] ? `screenshots/step-${index + 1}.jpg` : undefined,
      imageIssue: imageFailures[index + 1] ?? step.imageIssue,
    })),
  }
  entries['evidence.json'] = encoder.encode(JSON.stringify(evidence, null, 2))
  images.forEach((image, index) => { if (image) entries[`screenshots/step-${index + 1}.jpg`] = image.bytes })
  return zipSync(entries, { level: 0 })
}
