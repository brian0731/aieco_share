import type { H3Event } from 'h3'
import writeExcelFile, { type Row } from 'write-excel-file/node'
import { adminLocalDate, displayValue, sections, type AdminRow, type SectionKey } from '../../app/utils/admin-display'

export function adminExcelSheet(section: SectionKey, records: AdminRow[]) {
  const { columns, label } = sections[section]
  return excelSheet(label, columns.map(([, title]) => title), records.map(record => columns.map(([field]) => {
    const value = record[field]
    if (field.endsWith('_at')) {
      if (section === 'exchanges' && field === 'expires_at' && record.state === 'completed') return null
      return adminLocalDate(value, field) ?? null
    }
    return (field === 'balance' || field === 'minutes') && typeof value === 'number'
      ? { value, type: Number, format: '0" 分鐘"' }
      : displayValue(section, record, field)
  })))
}

export function excelSheet(sheet: string, headings: string[], records: Row[]) {
  const header: Row = headings.map(value => ({ value, type: String, fontWeight: 'bold', color: '#FFFFFF', backgroundColor: '#006A61' }))
  return { sheet, data: [header, ...records], stickyRowsCount: 1, dateFormat: 'yyyy-mm-dd hh:mm', columns: headings.map(() => ({ width: 23 })) }
}

export async function downloadAdminExcel(event: H3Event, name: string, sheets: ReturnType<typeof excelSheet>[]) {
  const file = await writeExcelFile(sheets).toBuffer()
  setResponseHeader(event, 'Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="lifebuoy-${name}.xlsx"`)
  return send(event, file)
}
