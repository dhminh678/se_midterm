import { useMemo, useState } from 'react';
import { dateTime, request, useData } from './api';
import { calendarDate, dateKey, dateOnly, parseDate, timeOnly, reservationTimes } from './date-time';
import type { Booking, ReservationStatus, Table } from './types';
import { Feedback, Field, formValues, Grid, useAction, type ScreenProps } from './ui';

type FilterDraft = {
  from: string;
  to: string;
  status: '' | ReservationStatus;
  q: string;
};

type AppliedFilter = {
  from?: string;
  to?: string;
  status?: ReservationStatus;
  q?: string;
};

const EMPTY_DRAFT: FilterDraft = { from: '', to: '', status: '', q: '' };
const MAX_SEARCH_LENGTH = 100;

const RESERVATION_STATUS_OPTIONS: { value: ReservationStatus; label: string }[] = [
  { value: 'ACTIVE', label: 'Đang đặt' },
  { value: 'EXPIRED', label: 'Hết hạn' },
  { value: 'SEATED', label: 'Đã nhận khách' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];

function buildReservationsPath(tableId: string | undefined, filter: AppliedFilter) {
  const params = new URLSearchParams();
  if (tableId) params.set('table_id', tableId);
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  if (filter.status) params.set('status', filter.status);
  if (filter.q) params.set('q', filter.q);
  const query = params.toString();
  return query ? `/reservations?${query}` : '/reservations';
}

function validateAndBuildFilter(draft: FilterDraft): AppliedFilter {
  const fromText = draft.from.trim();
  const toText = draft.to.trim();
  const keyword = draft.q.trim();

  let from: string | undefined;
  let to: string | undefined;

  if (fromText) {
    try {
      from = parseDate(fromText);
    } catch (error) {
      throw new Error(`Từ ngày: ${error instanceof Error ? error.message : 'không hợp lệ'}`);
    }
  }
  if (toText) {
    try {
      to = parseDate(toText);
    } catch (error) {
      throw new Error(`Đến ngày: ${error instanceof Error ? error.message : 'không hợp lệ'}`);
    }
  }
  if (from && to && from > to) {
    throw new Error('Từ ngày không được lớn hơn đến ngày');
  }
  if (keyword.length > MAX_SEARCH_LENGTH) {
    throw new Error(`Từ khóa tìm kiếm tối đa ${MAX_SEARCH_LENGTH} ký tự`);
  }

  return {
    ...(from && { from }),
    ...(to && { to }),
    ...(draft.status && { status: draft.status }),
    ...(keyword && { q: keyword }),
  };
}

function bookingStatusLabel(booking: Booking) {
  const active = booking.status === 'ACTIVE' && Date.parse(booking.ends_at) > Date.now();
  if (!active && booking.status === 'ACTIVE') return 'Hết hạn';
  if (booking.status === 'ACTIVE') return 'Đang đặt';
  if (booking.status === 'CANCELLED') return 'Đã hủy';
  return 'Đã nhận khách';
}

function BookingTime({ booking }: { booking: Booking }) {
  if (dateKey(booking.starts_at) !== dateKey(booking.ends_at)) return <span className="booking-time">
    {dateTime(booking.starts_at)}<small>Đến {dateTime(booking.ends_at)}</small>
    <small className="legacy-booking">Lịch cũ qua ngày — cần điều chỉnh khi sửa</small>
  </span>;
  return <span className="booking-time">{dateOnly(booking.starts_at)}<small>{timeOnly(booking.starts_at)} – {timeOnly(booking.ends_at)}</small></span>;
}

export function Reservations({ tables, table, refresh, reload }: ScreenProps & { tables: Table[]; table?: Table }) {
  const [draft, setDraft] = useState<FilterDraft>(EMPTY_DRAFT);
  const [applied, setApplied] = useState<AppliedFilter>({});
  const [filterError, setFilterError] = useState('');

  const listPath = useMemo(
    () => buildReservationsPath(table?.id, applied),
    [table?.id, applied],
  );
  const bookings = useData<Booking[]>(listPath, refresh);
  const [edit, setEdit] = useState<Booking | null>(null);
  const [open, setOpen] = useState(false);
  const action = useAction(reload);
  const legacy = !!edit && dateKey(edit.starts_at) !== dateKey(edit.ends_at);

  const hasAppliedFilter = !!(applied.from || applied.to || applied.status || applied.q);
  const hasDraftInput = !!(draft.from || draft.to || draft.status || draft.q || filterError);
  const isLoading = bookings === null || bookings.loading;

  function applyFilter() {
    try {
      const next = validateAndBuildFilter(draft);
      setFilterError('');
      setApplied(next);
    } catch (error) {
      setFilterError(error instanceof Error ? error.message : 'Bộ lọc chưa hợp lệ');
    }
  }

  function resetFilter() {
    setDraft(EMPTY_DRAFT);
    setApplied({});
    setFilterError('');
  }

  return <section className="reservations" aria-label={table ? `Lịch đặt bàn ${table.table_number}` : 'Quản lý đặt bàn'}>
    <div className="section-title"><h3>{table ? 'Lịch đặt bàn' : 'Danh sách đặt bàn'}</h3>
      <button type="button" className="secondary" disabled={action.busy} onClick={() => { setEdit(null); setOpen(!open); }}>
        {open ? 'Đóng biểu mẫu' : 'Tạo đặt bàn'}</button></div>

    <form
      className="reservation-filters"
      role="search"
      aria-label="Bộ lọc đặt bàn"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        applyFilter();
      }}
    >
      <Field label="Từ ngày">
        <input
          name="filter_from"
          type="text"
          inputMode="numeric"
          placeholder="dd/mm/yyyy"
          maxLength={10}
          value={draft.from}
          onChange={(event) => setDraft((prev) => ({ ...prev, from: event.target.value }))}
          onBlur={(event) => {
            try {
              const formatted = calendarDate(parseDate(event.currentTarget.value));
              setDraft((prev) => ({ ...prev, from: formatted }));
            } catch {
              /* Giữ nguyên chuỗi người dùng nhập để tự sửa hoặc xem lỗi khi bấm Lọc. */
            }
          }}
        />
      </Field>
      <Field label="Đến ngày">
        <input
          name="filter_to"
          type="text"
          inputMode="numeric"
          placeholder="dd/mm/yyyy"
          maxLength={10}
          value={draft.to}
          onChange={(event) => setDraft((prev) => ({ ...prev, to: event.target.value }))}
          onBlur={(event) => {
            try {
              const formatted = calendarDate(parseDate(event.currentTarget.value));
              setDraft((prev) => ({ ...prev, to: formatted }));
            } catch {
              /* Giữ nguyên chuỗi người dùng nhập để tự sửa hoặc xem lỗi khi bấm Lọc. */
            }
          }}
        />
      </Field>
      <Field label="Trạng thái đặt bàn">
        <select
          name="filter_status"
          aria-label="Trạng thái đặt bàn"
          value={draft.status}
          onChange={(event) => setDraft((prev) => ({ ...prev, status: event.target.value as FilterDraft['status'] }))}
        >
          <option value="">Tất cả trạng thái</option>
          {RESERVATION_STATUS_OPTIONS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      </Field>
      <Field label="Tìm tên hoặc số điện thoại">
        <input
          name="filter_q"
          type="search"
          placeholder="Tên khách hoặc SĐT"
          value={draft.q}
          onChange={(event) => setDraft((prev) => ({ ...prev, q: event.target.value }))}
        />
      </Field>
      <div className="reservation-filter-actions">
        <button type="submit" disabled={isLoading}>Áp dụng lọc</button>
        <button
          type="button"
          className="secondary"
          disabled={!hasAppliedFilter && !hasDraftInput}
          onClick={resetFilter}
        >
          Xóa bộ lọc
        </button>
      </div>
    </form>

    <Feedback error={filterError || action.error} busy={action.busy} message={action.message} />

    {open && legacy && <p className="notice error" role="alert">Lịch cũ: {dateTime(edit.starts_at)} – {dateTime(edit.ends_at)}.
      Hãy sửa ngày hoặc giờ để xác nhận điều chỉnh về cùng ngày trước khi lưu. Dữ liệu cũ chưa bị thay đổi.</p>}
    {open && <form key={edit?.id ?? table?.id ?? 'new'} className="fields" aria-busy={action.busy} onSubmit={(event) => {
      event.preventDefault(); const body = formValues(event.currentTarget);
      void action.run(async () => {
        const bookingDate = parseDate(body.booking_date);
        const unchangedLegacy = legacy && edit
          && bookingDate === dateKey(edit.starts_at)
          && body.from_time.trim() === timeOnly(edit.starts_at)
          && body.to_time.trim() === timeOnly(edit.ends_at);
        if (unchangedLegacy) throw new Error('Hãy chủ động sửa ngày hoặc giờ của lịch cũ qua ngày trước khi lưu');
        const times = reservationTimes(body.booking_date, body.from_time, body.to_time, edit && !legacy ? edit : undefined);
        const { booking_date, from_time, to_time, ...details } = body;
        await request(edit ? `/reservations/${edit.id}` : '/reservations', {
          ...details, guest_count: Number(body.guest_count), ...times,
        }, edit ? 'PATCH' : 'POST');
        setEdit(null); setOpen(false);
      });
    }}>
      <Field label="Tên khách"><input name="guest_name" defaultValue={edit?.guest_name} required disabled={action.busy} /></Field>
      <Field label="Điện thoại"><input name="guest_phone" type="tel" defaultValue={edit?.guest_phone} required disabled={action.busy} /></Field>
      <Field label="Số khách"><input name="guest_count" type="number" min="1" defaultValue={edit?.guest_count ?? 1} required disabled={action.busy} /></Field>
      <Field label="Bàn"><select name="table_id" aria-label="Bàn" defaultValue={edit?.table_id ?? table?.id ?? ''} required disabled={action.busy}>
        <option value="">Chọn bàn</option>{tables.map((item) => <option key={item.id} value={item.id}>{item.table_number} · {item.capacity} chỗ</option>)}
      </select></Field>
      <Field label="Ngày đặt bàn"><input name="booking_date" type="text" inputMode="text" placeholder="dd/mm/yyyy" maxLength={10}
        aria-required="true" defaultValue={edit ? dateOnly(edit.starts_at) : ''} onBlur={(event) => {
          try { event.currentTarget.value = calendarDate(parseDate(event.currentTarget.value)); }
          catch { /* Keep incomplete/invalid input for correction and submit-time validation. */ }
        }} disabled={action.busy} /></Field>
      <Field label="Từ giờ"><input name="from_time" type="text" inputMode="text" placeholder="HH:mm" maxLength={5}
        aria-required="true" defaultValue={edit ? timeOnly(edit.starts_at) : ''} disabled={action.busy} /></Field>
      <Field label="Đến giờ"><input name="to_time" type="text" inputMode="text" placeholder="HH:mm" maxLength={5}
        aria-required="true" defaultValue={edit ? timeOnly(edit.ends_at) : ''} disabled={action.busy} /></Field>
      <Field label="Ghi chú đặt bàn"><input name="note" defaultValue={edit?.note ?? ''} maxLength={1000} disabled={action.busy} /></Field>
      <button disabled={action.busy}>Lưu đặt bàn</button>
    </form>}

    <Grid
      source={bookings}
      emptyMessage={hasAppliedFilter ? 'Không tìm thấy lịch đặt bàn phù hợp.' : 'Chưa có lịch đặt bàn.'}
      columns={['Khách', 'Bàn', 'Thời gian', 'Trạng thái', 'Thao tác']}
      rows={(bookings?.value ?? []).map((booking) => {
        const active = booking.status === 'ACTIVE' && Date.parse(booking.ends_at) > Date.now();
        return [
          <>{booking.guest_name}<small>{booking.guest_count} khách · {booking.guest_phone}</small></>,
          booking.table_number,
          <BookingTime booking={booking} />,
          bookingStatusLabel(booking),
          active && <div className="actions">
            <button type="button" className="secondary" disabled={action.busy} onClick={() => { setEdit(booking); setOpen(true); }}>Sửa đặt bàn</button>
            <button type="button" className="secondary" disabled={action.busy} onClick={() => {
              if (window.confirm('Hủy phiếu đặt bàn này?')) void action.run(() => request(`/reservations/${booking.id}`, { status: 'CANCELLED' }, 'PATCH'));
            }}>Hủy đặt bàn</button>
          </div>,
        ];
      })}
    />
  </section>;
}