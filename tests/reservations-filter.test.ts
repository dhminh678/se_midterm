import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupTestApp } from './support.js';

async function insertReservation(
  db: Awaited<ReturnType<typeof setupTestApp>>['db'],
  {
    tableId,
    guestName,
    guestPhone,
    guestCount = 2,
    startsAt,
    endsAt,
    status = 'ACTIVE',
    createdBy,
  }: {
    tableId: string;
    guestName: string;
    guestPhone: string;
    guestCount?: number;
    startsAt: string;
    endsAt: string;
    status?: 'ACTIVE' | 'SEATED' | 'CANCELLED';
    createdBy: string;
  },
) {
  const { rows } = await db.query(
    `INSERT INTO reservations (table_id, guest_name, guest_phone, guest_count, starts_at, ends_at, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [tableId, guestName, guestPhone, guestCount, startsAt, endsAt, status, createdBy],
  );
  return rows[0];
}

test('Reservations filter · A1–A10: ngày VN, trạng thái, tìm kiếm, escape LIKE, kết hợp, lỗi 400 và phân quyền', async (t) => {
  const { api, db, login } = await setupTestApp(t);
  const managerToken = await login('manager');
  const waiterToken = await login('waiter');
  const cashierToken = await login('cashier');
  const chefToken = await login('chef');

  const managerRow = (await db.query("SELECT id FROM employees WHERE username='manager'")).rows[0];
  const t1 = await api('/tables', 201, managerToken, { table_number: 'F01', capacity: 4 });
  const t2 = await api('/tables', 201, managerToken, { table_number: 'F02', capacity: 4 });

  // Ranh giới ngày Việt Nam: 2026-12-20 00:00:00+07:00 = 2026-12-19T17:00:00Z
  // và 2026-12-20 23:30:00+07:00 = 2026-12-20T16:30:00Z
  const active = await insertReservation(db, {
    tableId: t1.id,
    guestName: 'Nguyen Van An',
    guestPhone: '0901234567',
    startsAt: '2099-05-10T00:00:00+07:00',
    endsAt: '2099-05-10T01:30:00+07:00',
    status: 'ACTIVE',
    createdBy: managerRow.id,
  });
  const endOfDay = await insertReservation(db, {
    tableId: t1.id,
    guestName: 'Tran Thi Binh',
    guestPhone: '0912345678',
    startsAt: '2099-05-10T23:00:00+07:00',
    endsAt: '2099-05-10T23:59:00+07:00',
    status: 'SEATED',
    createdBy: managerRow.id,
  });
  const expired = await insertReservation(db, {
    tableId: t2.id,
    guestName: 'Le Quoc Cuong',
    guestPhone: '0987654321',
    startsAt: '2020-01-15T10:00:00+07:00',
    endsAt: '2020-01-15T11:30:00+07:00',
    status: 'ACTIVE',
    createdBy: managerRow.id,
  });
  const cancelled = await insertReservation(db, {
    tableId: t2.id,
    guestName: 'Khach 100%_test\\name',
    guestPhone: '0933000111',
    startsAt: '2020-01-16T18:00:00+07:00',
    endsAt: '2020-01-16T19:00:00+07:00',
    status: 'CANCELLED',
    createdBy: managerRow.id,
  });

  // A10: phân quyền giữ nguyên
  await api('/reservations', 401);
  await api('/reservations?status=ACTIVE', 403, cashierToken);
  await api('/reservations?status=ACTIVE', 403, chefToken);

  // A9: không truyền filter và lọc table_id
  const all = await api('/reservations', 200, waiterToken);
  assert.equal(all.length, 4);
  const onlyT1 = await api(`/reservations?table_id=${t1.id}`, 200, managerToken);
  assert.deepEqual(onlyT1.map((r: any) => r.id).sort(), [active.id, endOfDay.id].sort());

  // A1: trọn cả hai đầu ngày theo giờ Việt Nam
  const dayRes = await api('/reservations?from=2099-05-10&to=2099-05-10', 200, waiterToken);
  assert.deepEqual(dayRes.map((r: any) => r.id).sort(), [active.id, endOfDay.id].sort());

  // A2: chỉ nhập 1 đầu ngày
  const fromOnly = await api('/reservations?from=2099-05-10', 200, waiterToken);
  assert.equal(fromOnly.length, 2);
  const toOnly = await api('/reservations?to=2020-01-15', 200, waiterToken);
  assert.deepEqual(toOnly.map((r: any) => r.id), [expired.id]);

  // A3: đủ 4 trạng thái
  assert.deepEqual((await api('/reservations?status=ACTIVE', 200, waiterToken)).map((r: any) => r.id), [active.id]);
  assert.deepEqual((await api('/reservations?status=EXPIRED', 200, waiterToken)).map((r: any) => r.id), [expired.id]);
  assert.deepEqual((await api('/reservations?status=SEATED', 200, waiterToken)).map((r: any) => r.id), [endOfDay.id]);
  assert.deepEqual((await api('/reservations?status=CANCELLED', 200, waiterToken)).map((r: any) => r.id), [cancelled.id]);

  // A4: tìm một phần tên không phân biệt hoa thường
  const byName = await api('/reservations?q=van%20AN', 200, waiterToken);
  assert.deepEqual(byName.map((r: any) => r.id), [active.id]);

  // A5: tìm một phần số điện thoại
  const byPhone = await api('/reservations?q=3456', 200, waiterToken);
  assert.deepEqual(byPhone.map((r: any) => r.id).sort(), [active.id, endOfDay.id].sort());

  // A6: ký tự đặc biệt %, _, \ hiểu là chữ thường
  assert.deepEqual((await api('/reservations?q=%25', 200, waiterToken)).map((r: any) => r.id), [cancelled.id]);
  assert.deepEqual((await api('/reservations?q=_', 200, waiterToken)).map((r: any) => r.id), [cancelled.id]);
  assert.deepEqual((await api('/reservations?q=%5C', 200, waiterToken)).map((r: any) => r.id), [cancelled.id]);
  assert.equal((await api('/reservations?q=100%25_test%5Cname', 200, waiterToken)).length, 1);

  // A7: kết hợp nhiều điều kiện cùng lúc
  const combined = await api(
    `/reservations?table_id=${t1.id}&from=2099-05-10&to=2099-05-10&status=SEATED&q=binh`,
    200,
    waiterToken,
  );
  assert.deepEqual(combined.map((r: any) => r.id), [endOfDay.id]);

  // A8: lỗi 400
  await api('/reservations?from=2026-02-30', 400, waiterToken);
  await api('/reservations?to=20/12/2026', 400, waiterToken);
  await api('/reservations?from=2026-12-25&to=2026-12-20', 400, waiterToken);
  await api('/reservations?status=UNKNOWN', 400, waiterToken);
  await api(`/reservations?q=${'a'.repeat(101)}`, 400, waiterToken);
});