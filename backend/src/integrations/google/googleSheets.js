import { LENDING_STATUS } from '../../../../shared/features/lending/status.js';
import {
  loanColumnMapping,
  LENDING_SHEETS,
  RETURN_TIME_HEADER,
} from '../../core/lending/schema.js';
import { google } from 'googleapis';
import { manageGoogleClient } from './request-manager.js';
import { columnName } from '../../features/records/search.js';
import {
  PICKUP_TIMES,
  PICKUP_TIME_PATTERN,
} from '../../../../shared/features/lending/formConstants.js';
const quote = (name) => `'${name.replaceAll("'", "''")}'`;
const reportTitle = 'รายงานครุภัณฑ์ ปี 70';
const reportTrashTitle = 'รายการที่ลบ';
const disposalTitle = 'รายการเสนอจำหน่าย';
const appointmentKeys = {
  pickup: 'iqi-loan-pickup-times',
  return: 'iqi-return-times',
};

function assertReportWriteAllowed(spreadsheetId) {
  if (
    process.env.VERCEL_ENV !== 'production' &&
    spreadsheetId === '1IvDnE8yCqN232ZuaXgNSj-42Zm4k1IjDYFNgsXXWdHo'
  )
    throw Object.assign(new Error('กรุณาตั้งชีตรายงานทดสอบแยกจาก Production ก่อนบันทึก'), {
      status: 403,
    });
}
export class GoogleSheets {
  constructor(config) {
    this.config = config;
    const auth = new google.auth.GoogleAuth({
      ...(config.serviceAccount
        ? { credentials: config.serviceAccount }
        : { keyFile: config.keyFile }),
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    this.api = manageGoogleClient(google.sheets({ version: 'v4', auth }));
  }
  async initialize() {
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId: this.config.spreadsheetId,
      fields: 'sheets.properties',
    });
    const names = data.sheets.map((s) => s.properties.title);
    const missing = LENDING_SHEETS.filter((s) => !names.includes(s));
    if (missing.length)
      throw Object.assign(new Error(`ไม่พบ Sheet: ${missing.join(', ')}`), { status: 422 });
  }
  async readAssetReportExport() {
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId: this.config.spreadsheetId,
      fields: 'sheets.properties.title',
    });
    if (!data.sheets.some((sheet) => sheet.properties.title === reportTitle))
      throw Object.assign(new Error('ไม่พบชีต รายงานครุภัณฑ์ ปี 70'), { status: 404 });
    const response = await this.api.spreadsheets.values.get({
      spreadsheetId: this.config.spreadsheetId,
      range: quote(reportTitle),
      valueRenderOption: 'FORMATTED_VALUE',
    });
    return response.data.values || [];
  }
  async readReadyToBorrow() {
    const { data } = await this.api.spreadsheets.values.get({
      spreadsheetId: this.config.spreadsheetId,
      range: "'พร้อมยืม'!A:AZ",
      valueRenderOption: 'FORMATTED_VALUE',
    });
    return data.values || [];
  }
  assertReportWriteAllowed() {
    assertReportWriteAllowed(this.config.spreadsheetId);
  }
  async readDisposal() {
    const spreadsheetId = this.config.spreadsheetId;
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets.properties.title',
    });
    if (!data.sheets.some(({ properties }) => properties.title === disposalTitle)) return null;
    const result = await this.api.spreadsheets.values.get({
      spreadsheetId,
      range: quote(disposalTitle),
      valueRenderOption: 'UNFORMATTED_VALUE',
    });
    return result.data.values ?? [];
  }
  async writeDisposal(headers, row, values, create, initialize = create) {
    this.assertReportWriteAllowed();
    const spreadsheetId = this.config.spreadsheetId;
    const sheets = this.api.spreadsheets;
    if (create) {
      await sheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              addSheet: {
                properties: { title: disposalTitle, gridProperties: { frozenRowCount: 1 } },
              },
            },
          ],
        },
      });
    }
    if (initialize) {
      await sheets.values.update({
        spreadsheetId,
        range: quote(disposalTitle) + '!A1',
        valueInputOption: 'RAW',
        requestBody: { values: [headers, values] },
      });
      return;
    }
    const range = quote(disposalTitle) + (row ? `!A${row}:P${row}` : '!A:P');
    if (!values) return sheets.values.clear({ spreadsheetId, range });
    const request = {
      spreadsheetId,
      range,
      valueInputOption: 'RAW',
      requestBody: { values: [values] },
    };
    if (row) return sheets.values.update(request);
    return sheets.values.append({ ...request, insertDataOption: 'INSERT_ROWS' });
  }
  async appendAssetReportEntry(values, catalogRow) {
    const spreadsheetId = this.config.spreadsheetId;
    assertReportWriteAllowed(spreadsheetId);
    const range = quote(reportTitle);
    const { data } = await this.api.spreadsheets.values.get({
      spreadsheetId,
      range: `${range}!1:1`,
    });
    const [headers = []] = data.values || [];
    if (
      Object.keys(values).some((field) => headers.filter((header) => header === field).length !== 1)
    )
      throw Object.assign(new Error('หัวคอลัมน์รายงานไม่ตรงกับแบบฟอร์ม'), { status: 422 });
    if (catalogRow) {
      const metadata = await this.api.spreadsheets.get({
        spreadsheetId,
        fields: 'sheets(properties(sheetId,title))',
      });
      const append = (title, row) => {
        const sheet = metadata.data.sheets.find((s) => s.properties.title === title);
        if (!sheet) throw Object.assign(new Error('ไม่พบชีต ' + title), { status: 404 });
        return {
          appendCells: {
            sheetId: sheet.properties.sheetId,
            fields: 'userEnteredValue',
            rows: [
              {
                values: row.map((value) => ({
                  userEnteredValue:
                    typeof value === 'number'
                      ? { numberValue: value }
                      : { stringValue: String(value ?? '') },
                })),
              },
            ],
          },
        };
      };
      await this.api.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            append(
              reportTitle,
              headers.map((header) => (Object.hasOwn(values, header) ? values[header] : '')),
            ),
            append('พร้อมยืม', catalogRow),
          ],
        },
      });
      return;
    }
    await this.api.spreadsheets.values.append({
      spreadsheetId,
      range: `${range}!A1:${columnName(headers.length - 1)}`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: [headers.map((header) => (Object.hasOwn(values, header) ? values[header] : null))],
      },
    });
  }
  async editAssetReportEntry(row, expected, values) {
    const spreadsheetId = this.config.spreadsheetId;
    assertReportWriteAllowed(spreadsheetId);
    const range = quote(reportTitle);
    const { data } = await this.api.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: [`${range}!1:1`, `${range}!${row}:${row}`],
      valueRenderOption: 'FORMATTED_VALUE',
    });
    const [headers = [], record = []] = (data.valueRanges ?? []).map(({ values }) => values?.[0]);
    if (record.length !== expected.length || record.some((cell, index) => cell !== expected[index]))
      throw Object.assign(new Error('รายการเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนแก้ไข'), { status: 409 });
    const updates = Object.entries(values).map(([header, value]) => {
      if (headers.filter((column) => column === header).length !== 1)
        throw Object.assign(new Error('หัวคอลัมน์รายงานไม่ตรงกับแบบฟอร์ม'), { status: 422 });
      return { range: `${range}!${columnName(headers.indexOf(header))}${row}`, values: [[value]] };
    });
    await this.api.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: 'RAW', data: updates },
    });
  }
  async trashAssetReportEntry(row, expected) {
    const spreadsheetId = this.config.spreadsheetId;
    assertReportWriteAllowed(spreadsheetId);
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets.properties(sheetId,title,gridProperties)',
    });
    const sheets = data.sheets.map(({ properties }) => properties);
    const source = sheets.find(({ title }) => title === reportTitle);
    if (!source) throw Object.assign(new Error('ไม่พบชีตรายงานครุภัณฑ์'), { status: 404 });
    const trash = sheets.find(({ title }) => title === reportTrashTitle);
    const ranges = [`${quote(reportTitle)}!${row}:${row}`];
    if (trash) ranges.push(`${quote(reportTitle)}!1:1`, `${quote(reportTrashTitle)}!1:1`);
    const current = await this.api.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges,
      valueRenderOption: 'FORMATTED_VALUE',
    });
    const [record = [], reportHeaders, trashHeaders] = (current.data.valueRanges ?? []).map(
      ({ values }) => values?.[0],
    );
    if (record.length !== expected.length || record.some((cell, index) => cell !== expected[index]))
      throw Object.assign(new Error('รายการเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนย้าย'), {
        status: 409,
      });
    if (
      trash &&
      (!reportHeaders?.length || JSON.stringify(reportHeaders) !== JSON.stringify(trashHeaders))
    )
      throw Object.assign(new Error('หัวคอลัมน์ในแท็บรายการที่ลบไม่ตรงกับรายงาน'), { status: 422 });

    const width = source.gridProperties.columnCount;
    let trashId = trash?.sheetId ?? 1;
    while (!trash && sheets.some(({ sheetId }) => sheetId === trashId)) trashId++;
    const sourceRange = (index) => ({
      sheetId: source.sheetId,
      startRowIndex: index,
      endRowIndex: index + 1,
      startColumnIndex: 0,
      endColumnIndex: width,
    });
    const requests = [];
    if (!trash) {
      requests.push(
        {
          addSheet: {
            properties: {
              sheetId: trashId,
              title: reportTrashTitle,
              gridProperties: { rowCount: 2, columnCount: width },
            },
          },
        },
        {
          copyPaste: {
            source: sourceRange(0),
            destination: { ...sourceRange(0), sheetId: trashId },
            pasteType: 'PASTE_NORMAL',
          },
        },
      );
    } else {
      if (trash.gridProperties.columnCount < width)
        requests.push({
          appendDimension: {
            sheetId: trashId,
            dimension: 'COLUMNS',
            length: width - trash.gridProperties.columnCount,
          },
        });
      requests.push({
        insertDimension: {
          range: { sheetId: trashId, dimension: 'ROWS', startIndex: 1, endIndex: 2 },
          inheritFromBefore: true,
        },
      });
    }
    // Cut cells in the same batch so the backup and removal succeed together without shifting source rows.
    requests.push({
      cutPaste: {
        source: sourceRange(row - 1),
        destination: { sheetId: trashId, rowIndex: 1, columnIndex: 0 },
        pasteType: 'PASTE_NORMAL',
      },
    });
    await this.api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
  }
  async appendReadyToBorrow(row) {
    await this.api.spreadsheets.values.append({
      spreadsheetId: this.config.spreadsheetId,
      range: "'พร้อมยืม'!A:AZ",
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [row] },
    });
  }
  async clearReadyToBorrow(row) {
    if (!Number.isInteger(row) || row < 2)
      throw Object.assign(new Error('ข้อมูลแถวไม่ถูกต้อง'), { status: 400 });
    await this.api.spreadsheets.values.clear({
      spreadsheetId: this.config.spreadsheetId,
      range: `'พร้อมยืม'!${row}:${row}`,
    });
  }
  async readPhotoReferences() {
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId: this.config.spreadsheetId,
      fields: 'sheets.properties.title',
    });
    const ranges = data.sheets.map((sheet) => quote(sheet.properties.title));
    if (!ranges.length) throw new Error('ไม่พบชีตสำหรับตรวจการใช้รูป');
    const response = await this.api.spreadsheets.values.batchGet({
      spreadsheetId: this.config.spreadsheetId,
      ranges,
      valueRenderOption: 'FORMULA',
    });
    if (response.data.valueRanges?.length !== ranges.length)
      throw new Error('ตรวจการใช้รูปในชีตไม่ครบ');
    return response.data.valueRanges.flatMap((range) => (range.values || []).flat());
  }
  async addReadyToBorrowCategory(index) {
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId: this.config.spreadsheetId,
      fields: 'sheets.properties',
    });
    const sheet = data.sheets.find((entry) => entry.properties.title === 'พร้อมยืม')?.properties;
    if (!sheet) throw Object.assign(new Error('ไม่พบชีตพร้อมยืม'), { status: 404 });
    const requests = [];
    if (sheet.gridProperties.columnCount <= index)
      requests.push({
        appendDimension: {
          sheetId: sheet.sheetId,
          dimension: 'COLUMNS',
          length: index + 1 - sheet.gridProperties.columnCount,
        },
      });
    requests.push({
      updateCells: {
        range: {
          sheetId: sheet.sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: index,
          endColumnIndex: index + 1,
        },
        rows: [{ values: [{ userEnteredValue: { stringValue: 'หมวดหมู่' } }] }],
        fields: 'userEnteredValue',
      },
    });
    await this.api.spreadsheets.batchUpdate({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: { requests },
    });
  }
  async writeReadyToBorrowPhoto(row, headers, url, at) {
    await this.api.spreadsheets.values.batchUpdate({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: {
        valueInputOption: 'RAW',
        data: [
          {
            range: `'พร้อมยืม'!${columnName(headers.indexOf('รูป (ลิงก์)'))}${row}`,
            values: [[url]],
          },
          {
            range: `'พร้อมยืม'!${columnName(headers.indexOf('วันที่อัปเดตล่าสุด'))}${row}`,
            values: [[at]],
          },
        ],
      },
    });
  }
  async readLoanSheets() {
    const { data } = await this.api.spreadsheets.values.batchGet({
      spreadsheetId: this.config.spreadsheetId,
      ranges: ["'รายการยืมครุภัณฑ์'!A:AZ", "'รายการคืนครุภัณฑ์'!A:U"],
      valueRenderOption: 'FORMATTED_VALUE',
    });
    return { loans: data.valueRanges[0].values || [], returns: data.valueRanges[1].values || [] };
  }
  async updateReturnStatus(id, status, responsible, condition, comment) {
    const grid = await this.readLoanSheets();
    const matches = grid.returns.flatMap((row, index) => (row[0] === id ? [index] : []));
    if (matches.length !== 1 || matches[0] < 1)
      throw Object.assign(new Error('ไม่พบรายการคืนหรือรหัสซ้ำ'), { status: 409 });
    const index = matches[0];
    const updates = [
      {
        range: `'รายการคืนครุภัณฑ์'!N${index + 1}:P${index + 1}`,
        values: [[condition || grid.returns[index][13] || '', status, responsible]],
      },
    ];
    if (comment !== undefined)
      updates.push(...this.commentUpdates('รายการคืนครุภัณฑ์', grid.returns, index + 1, comment));
    if (status === 'เสร็จสิ้น') {
      const { indices } = loanColumnMapping(grid.loans[0]);
      const loans = grid.loans.flatMap((row, i) =>
        i > 0 &&
        row[indices[0]] === grid.returns[index][1] &&
        row[indices[1]] === grid.returns[index][2]
          ? [i]
          : [],
      );
      if (loans.length !== 1 || loans[0] < 1)
        throw Object.assign(new Error('ไม่พบรายการยืมที่เชื่อมกับคำขอคืน'), { status: 409 });
      updates.push({
        range: `'รายการยืมครุภัณฑ์'!${columnName(indices[14])}${loans[0] + 1}`,
        values: [['เสร็จสิ้น']],
      });
    }
    await this.api.spreadsheets.values.batchUpdate({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: { valueInputOption: 'RAW', data: updates },
    });
  }
  async updateLoanStatus(id, status, responsible, comment, pickup) {
    const data = await this.readLoanSheets();
    const { indices } = loanColumnMapping(data.loans[0]);
    const indexes = data.loans.flatMap((row, index) =>
      index > 0 && row[indices[0]] === id ? [index + 1] : [],
    );
    if (indexes.length !== 1)
      throw Object.assign(new Error('รายการยืมเปลี่ยนไป กรุณาโหลดใหม่'), { status: 409 });
    const headers = [...data.loans[0]];
    const extraUpdates = [];
    const addField = (name, value) => {
      let index = headers.indexOf(name);
      if (index < 0) {
        index = headers.length;
        headers.push(name);
        extraUpdates.push({ range: `'รายการยืมครุภัณฑ์'!${columnName(index)}1`, values: [[name]] });
      }
      extraUpdates.push({
        range: `'รายการยืมครุภัณฑ์'!${columnName(index)}${indexes[0]}`,
        values: [[value]],
      });
    };
    if (comment !== undefined) addField('comment', comment);
    if (pickup !== undefined) {
      addField('วันที่นัดรับ', pickup.date);
      addField('เวลานัดรับ', pickup.time);
    }
    if (headers.length > data.loans[0].length) {
      const metadata = await this.api.spreadsheets.get({
        spreadsheetId: this.config.spreadsheetId,
        fields: 'sheets.properties',
      });
      const sheet = metadata.data.sheets.find(
        (entry) => entry.properties.title === 'รายการยืมครุภัณฑ์',
      )?.properties;
      if (!sheet) throw Object.assign(new Error('ไม่พบชีตรายการยืมครุภัณฑ์'), { status: 404 });
      if (headers.length > sheet.gridProperties.columnCount)
        await this.api.spreadsheets.batchUpdate({
          spreadsheetId: this.config.spreadsheetId,
          requestBody: {
            requests: [
              {
                appendDimension: {
                  sheetId: sheet.sheetId,
                  dimension: 'COLUMNS',
                  length: headers.length - sheet.gridProperties.columnCount,
                },
              },
            ],
          },
        });
    }
    await this.api.spreadsheets.values.batchUpdate({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: {
        valueInputOption: 'RAW',
        data: [
          ...extraUpdates,
          {
            range: `'รายการยืมครุภัณฑ์'!${columnName(indices[14])}${indexes[0]}`,
            values: [[status]],
          },
          {
            range: `'รายการยืมครุภัณฑ์'!${columnName(indices[15])}${indexes[0]}`,
            values: [[responsible]],
          },
        ],
      },
    });
  }
  commentUpdates(title, grid, row, comment) {
    const existing = grid[0].indexOf('comment');
    const column = columnName(existing < 0 ? grid[0].length : existing);
    return [
      ...(existing < 0 ? [{ range: `${quote(title)}!${column}1`, values: [['comment']] }] : []),
      { range: `${quote(title)}!${column}${row}`, values: [[comment]] },
    ];
  }
  async searchSpreadsheetSettings(metadataKey) {
    const { data } = await this.api.spreadsheets.developerMetadata.search({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: { dataFilters: [{ developerMetadataLookup: { metadataKey } }] },
    });
    return (data.matchedDeveloperMetadata ?? []).map(({ developerMetadata }) => developerMetadata);
  }
  async createSpreadsheetSettingSlot(metadataKey, metadataValue, metadataId, expired) {
    try {
      await this.api.spreadsheets.batchUpdate({
        spreadsheetId: this.config.spreadsheetId,
        requestBody: {
          requests: [
            {
              createDeveloperMetadata: {
                developerMetadata: {
                  metadataId, metadataKey, metadataValue,
                  location: { spreadsheet: true },
                  visibility: 'DOCUMENT',
                },
              },
            },
            ...expired.map((value) => ({
              deleteDeveloperMetadata: {
                dataFilter: { developerMetadataLookup: { metadataKey, metadataValue: value } },
              },
            })),
          ],
        },
      });
      return true;
    } catch (error) {
      if ([400, 409].includes(error.response?.status ?? error.code)) {
        // Check the slot on the next read instead of assuming a failed write was applied.
        const metadata = await this.searchSpreadsheetSettings(metadataKey);
        if (metadata.some((entry) => entry.metadataId === metadataId)) return false;
      }
      throw error;
    }
  }
  async readSpreadsheetSetting(metadataKey) {
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId: this.config.spreadsheetId,
      fields: 'developerMetadata(metadataKey,metadataValue)',
    });
    return data.developerMetadata?.find((item) => item.metadataKey === metadataKey)?.metadataValue;
  }
  async readPickupSlots(kind = 'pickup') {
    const setting = await this.readSpreadsheetSetting(appointmentKeys[kind]);
    const slots = new Map(PICKUP_TIMES.map((time) => [time, !setting]));
    for (const entry of setting?.split(',') ?? []) {
      const disabled = entry.startsWith('!');
      const time = disabled ? entry.slice(1) : entry;
      if (PICKUP_TIME_PATTERN.test(time)) slots.set(time, !disabled);
    }
    return [...slots]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([time, enabled]) => ({ time, enabled }));
  }
  async readPickupTimes(kind = 'pickup') {
    return (await this.readPickupSlots(kind))
      .filter((slot) => slot.enabled)
      .map((slot) => slot.time);
  }
  async writePickupSlots(slots, kind = 'pickup') {
    await this.writeSpreadsheetSetting(
      appointmentKeys[kind],
      slots.map(({ time, enabled }) => (enabled ? time : `!${time}`)).join(',') || 'closed',
    );
  }
  async writeSpreadsheetSetting(metadataKey, metadataValue) {
    await this.api.spreadsheets.batchUpdate({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: {
        requests: [
          {
            deleteDeveloperMetadata: {
              dataFilter: { developerMetadataLookup: { metadataKey } },
            },
          },
          {
            createDeveloperMetadata: {
              developerMetadata: {
                metadataKey,
                metadataValue,
                location: { spreadsheet: true },
                visibility: 'DOCUMENT',
              },
            },
          },
        ],
      },
    });
  }
  async appendLoanRows(kind, rows, { email = '', pickup, returnTime } = {}) {
    const title = kind === 'loans' ? 'รายการยืมครุภัณฑ์' : 'รายการคืนครุภัณฑ์';
    const { data } = await this.api.spreadsheets.get({
      spreadsheetId: this.config.spreadsheetId,
      fields: 'sheets.properties',
    });
    const sheet = data.sheets.find((s) => s.properties.title === title)?.properties;
    const sheetId = sheet?.sheetId;
    if (sheetId === undefined) throw new Error('ไม่พบชีต ' + title);
    const statusUpdates = [];
    const grids = await this.readLoanSheets();
    const grid = grids.loans;
    const mapping = loanColumnMapping(grid[0]);
    const originalHeaders = grids[kind][0];
    const headers = [...originalHeaders];
    const appointmentColumns = pickup
      ? [
          ['วันที่นัดรับ', pickup.date],
          ['เวลานัดรับ', pickup.time],
        ]
      : returnTime
        ? [[RETURN_TIME_HEADER, returnTime]]
        : [];
    for (const [name] of appointmentColumns) if (!headers.includes(name)) headers.push(name);
    if (headers.length > originalHeaders.length) {
      const remaining = headers.length - sheet.gridProperties.columnCount;
      if (remaining > 0)
        statusUpdates.push({
          appendDimension: { sheetId, dimension: 'COLUMNS', length: remaining },
        });
      statusUpdates.push({
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: originalHeaders.length },
          rows: [
            {
              values: headers.slice(originalHeaders.length).map((name) => ({
                userEnteredValue: { stringValue: name },
              })),
            },
          ],
          fields: 'userEnteredValue',
        },
      });
    }
    if (kind === 'loans') {
      rows = rows.map((row) => {
        const values = Array(headers.length).fill('');
        mapping.indices.forEach((column, index) => {
          values[column] = row[index] ?? '';
        });
        if (mapping.emailIndex >= 0) values[mapping.emailIndex] = email;
        for (const [name, value] of appointmentColumns) values[headers.indexOf(name)] = value;
        return values;
      });
    }
    if (kind === 'returns') {
      if (returnTime) {
        const column = headers.indexOf(RETURN_TIME_HEADER);
        rows = rows.map((row) => {
          const values = Array.from({ length: headers.length }, (_, index) => row[index] ?? '');
          values[column] = returnTime;
          return values;
        });
      }
      const loanSheet = data.sheets.find((s) => s.properties.title === 'รายการยืมครุภัณฑ์')
        ?.properties.sheetId;
      for (const row of rows.filter(
        (r) =>
          r[2] && [LENDING_STATUS.RETURN_RECEIVED, LENDING_STATUS.RETURN_PENDING].includes(r[14]),
      )) {
        const index = grid.findIndex((r, i) => i > 0 && r[mapping.indices[1]] === row[2]);
        if (index < 1 || loanSheet === undefined) throw new Error('ไม่พบรายการยืมสำหรับรับคืน');
        statusUpdates.push({
          updateCells: {
            start: { sheetId: loanSheet, rowIndex: index, columnIndex: mapping.indices[14] },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: {
                      stringValue:
                        row[14] === LENDING_STATUS.RETURN_RECEIVED
                          ? LENDING_STATUS.RETURNED
                          : 'รอดำเนินการคืน',
                    },
                  },
                ],
              },
            ],
            fields: 'userEnteredValue',
          },
        });
      }
    }
    await this.api.spreadsheets.batchUpdate({
      spreadsheetId: this.config.spreadsheetId,
      requestBody: {
        requests: [
          ...statusUpdates,
          {
            appendCells: {
              sheetId,
              rows: rows.map((row) => ({
                values: row.map((value) => ({ userEnteredValue: { stringValue: String(value) } })),
              })),
              fields: 'userEnteredValue',
            },
          },
        ],
      },
    });
  }
}
