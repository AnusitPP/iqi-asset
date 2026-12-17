import { bangkokIsoDate } from '../../../../shared/core/extensions/dates.js';
import { createRequestNumber } from '../../core/lending/request-number.js';
import { assetIdentityKey } from '../../../../shared/features/catalog/search.js';
import {
  LENDING_REQUEST_TYPE,
  LENDING_STATUS,
} from '../../../../shared/features/lending/status.js';
import { randomUUID } from 'node:crypto';
import { formatBangkokTimestamp as currentBangkokTimestamp } from '../../../../shared/core/extensions/dates.js';
import { throwHttpError } from '../../core/errors/errors.js';
import {
  validateRequiredText as validateText,
  validateIsoDate,
} from '../../core/validation/values.js';
import { fingerprintJson as fingerprintRequest } from '../../core/security/fingerprint.js';
import {
  LOAN_TYPES,
  PICKUP_TIME_PATTERN,
} from '../../../../shared/features/lending/formConstants.js';
export class LoanRequestService {
  constructor(ledger) {
    this.ledger = ledger;
  }
  submit(body) {
    return this.ledger.withWriteLock(async () => {
      const requestData = {
        ...this.ledger.validateRequestBody(body, LOAN_TYPES),
        purpose: validateText(body.purpose, 500),
        start: validateIsoDate(body.start),
        due: validateIsoDate(body.due),
      };
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      if (body.serviceMode === true && !email) throwHttpError(400, 'กรุณาระบุอีเมลผู้ยืม');
      if (email && (email.length > 254 || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email)))
        throwHttpError(400, 'อีเมลผู้ยืมไม่ถูกต้อง');
      if (body.serviceMode === true) {
        requestData.email = email;
        requestData.serviceMode = true;
      }
      if (requestData.due < requestData.start) throwHttpError(400, 'กำหนดคืนต้องไม่ก่อนวันที่ยืม');
      if (body.pickupTime !== undefined && body.pickupTime !== '') {
        if (typeof body.pickupTime !== 'string' || !PICKUP_TIME_PATTERN.test(body.pickupTime))
          throwHttpError(400, 'กรุณาเลือกเวลานัดรับจากรายการ');
        requestData.pickupTime = body.pickupTime;
      }
      if (body.pickupDate !== undefined && body.pickupDate !== '')
        requestData.pickupDate = validateIsoDate(body.pickupDate);
      const today = bangkokIsoDate();
      if (requestData.start < today) throwHttpError(400, 'วันที่ยืมต้องไม่ย้อนหลัง');
      if ((Date.parse(requestData.due) - Date.parse(requestData.start)) / 86400000 > 7)
        throwHttpError(400, 'กำหนดคืนต้องไม่เกิน 7 วันหลังวันยืม');
      await this.ledger.resolveCatalogSelection(body, requestData);
      const hash = fingerprintRequest(requestData),
        ledgerState = await this.ledger.readLedger(),
        existing = ledgerState.loans.filter(
          (sourceRecord) => sourceRecord[17] === requestData.requestId,
        );
      if (existing.length) {
        if (existing.some((sourceRecord) => sourceRecord[18] !== hash))
          throwHttpError(409, 'รหัสคำขอถูกใช้กับข้อมูลอื่นแล้ว');
        return { id: existing[0][0], unchanged: true };
      }
      if (!requestData.pickupTime) throwHttpError(400, 'กรุณาเลือกเวลานัดรับ');
      const pickupDate = requestData.pickupDate || requestData.start;
      if (pickupDate < today || pickupDate > requestData.due)
        throwHttpError(400, 'กรุณาเลือกวันที่นัดรับตั้งแต่วันนี้ถึงวันกำหนดคืน');
      if (!(await this.ledger.adapter.readPickupTimes()).includes(requestData.pickupTime))
        throwHttpError(409, 'เวลานัดรับนี้ปิดแล้ว กรุณาเลือกเวลาใหม่');
      if (
        requestData.selected &&
        !(await this.ledger.readAvailableAssets()).records.some(
          (sourceRecord) =>
            assetIdentityKey(sourceRecord) === assetIdentityKey(requestData.selected),
        )
      )
        throwHttpError(409, 'อุปกรณ์นี้ไม่พร้อมยืม กรุณาค้นหาใหม่');
      if (
        requestData.identifier !== '-' &&
        ledgerState.active.some(
          (sourceRecord) =>
            sourceRecord[7] === requestData.identifier ||
            sourceRecord[8] === requestData.identifier,
        )
      )
        throwHttpError(409, 'อุปกรณ์นี้มีรายการยืมค้างอยู่');
      const id = createRequestNumber('L', ledgerState.loans);
      await this.ledger.adapter.appendLoanRows(
        'loans',
        [
          [
            id,
            randomUUID(),
            currentBangkokTimestamp(),
            requestData.borrower,
            requestData.team,
            LENDING_REQUEST_TYPE.LOAN,
            requestData.category,
            requestData.identifier,
            requestData.selected?.serial || '',
            requestData.selected?.name || '',
            requestData.purpose,
            requestData.start,
            requestData.due,
            requestData.notes,
            LENDING_STATUS.LOAN_PENDING,
            '',
            '',
            requestData.requestId,
            hash,
          ],
        ],
        {
          email,
          pickup: { date: pickupDate, time: requestData.pickupTime },
        },
      );
      if (
        !(await this.ledger.readLedger()).loans.some(
          (sourceRecord) => sourceRecord[17] === requestData.requestId && sourceRecord[18] === hash,
        )
      )
        throwHttpError(502, 'ยืนยันการบันทึกไม่ได้ กรุณาลองคำขอเดิม');
      return { id };
    });
  }
}
