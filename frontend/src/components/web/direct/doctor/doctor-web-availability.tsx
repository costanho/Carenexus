import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';
import {
  availabilityServerIssues, blocksOfDay, breakStart, copyToEmptyWeekdays, DEFAULT_SLOT_MINUTES, draftsOf, hourLabel, isWholeDays, lastWholeDay,
  MAX_BLOCKS_PER_DAY, MAX_REASON_LENGTH, MAX_SLOT_MINUTES, MIN_SLOT_MINUTES, newBlockDraft, NO_ISSUES, suggestBlock,
  TIME_STEP_MINUTES, timeOffSchema, timeOfMinutes, toAvailabilityRequest, toTimeOffRequest, useDoctorAvailability, useDoctorTimeOff,
  validateAvailability, WEEKDAYS,
  type AvailabilityIssues, type BlockDraft, type ClinicHours, type DoctorAvailability, type DoctorAvailabilityState,
  type TimeOff, type TimeOffFormValues,
} from '@/hooks/use-doctor-availability';
import { useSectionNav } from '@/hooks/use-section-nav';
import {
  ariaLevel, Banner, Button, colors, DateField, ErrorView, fontSize, FormActions, FormError, IconButton, LoadingView,
  Modal, NoAccessView, PagedList, radius, Screen, SectionCard, SelectField, type SelectOption, space, StatusBadge,
  IS_WEB, SwitchField, Tabs, TextField, TimeField,
} from '@/components/web/ui';
import type { ApiError } from '@/lib/api/errors';
import type { SectionProps } from '@/lib/nav/sections';
import { clinicNowLocal, clinicToday, clinicZoneLabel, formatClinicDate, formatClinicDateTime } from '@/lib/time/clinic';
import { confirmAction } from '@/lib/ui/dialogs';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function slotLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? h : `${h} ${rest} minutes`;
}

const SLOT_OPTIONS: SelectOption[] = Array.from(
  { length: (MAX_SLOT_MINUTES - MIN_SLOT_MINUTES) / TIME_STEP_MINUTES + 1 },
  (_, i) => {
    const minutes = MIN_SLOT_MINUTES + i * TIME_STEP_MINUTES;
    return { value: String(minutes), label: slotLabel(minutes) };
  },
);

function clinicHoursText(clinic: ClinicHours | null): string {
  if (!clinic) return 'clinic hours';
  const close = clinic.closeHour >= 24 ? 'midnight' : hourLabel(clinic.closeHour);
  return `clinic hours (${hourLabel(clinic.openHour)} to ${close}${clinic.allowWeekends ? '' : ', Monday to Friday'})`;
}

/** No blocks means clinic defaults, regardless of the previous timings. */
function requestKey(slotMinutes: number, consultationMinutes: number, blocks: readonly BlockDraft[]): string {
  return blocks.length === 0 ? 'clinic-hours' : JSON.stringify(toAvailabilityRequest(slotMinutes, consultationMinutes, blocks).body);
}

/** Field messages of the editor: the server's answer to the last save wins over the local check. */
function mergeIssues(local: AvailabilityIssues, server: AvailabilityIssues | null): AvailabilityIssues {
  if (!server) return local;
  const blocks: AvailabilityIssues['blocks'] = { ...local.blocks };
  for (const [id, entry] of Object.entries(server.blocks)) blocks[id] = { ...blocks[id], ...entry };
  return {
    slotMinutes: server.slotMinutes ?? local.slotMinutes,
    consultationMinutes: server.consultationMinutes ?? local.consultationMinutes,
    blocks,
    days: { ...local.days, ...server.days },
    valid: local.valid,
  };
}

function timeOffText(timeOff: TimeOff, timeZone: string): string {
  if (isWholeDays(timeOff)) {
    const first = formatClinicDate(timeOff.startsAt, timeOff.startsAt);
    const lastDay = lastWholeDay(timeOff.endsAt);
    return lastDay === timeOff.startsAt.slice(0, 10)
      ? `${first} (all day)`
      : `${first} to ${formatClinicDate(`${lastDay}T00:00:00`, lastDay)} (all day)`;
  }
  return `${formatClinicDateTime(timeOff.startsAt, timeOff.startsAt, timeZone)} to ${formatClinicDateTime(timeOff.endsAt, timeOff.endsAt, timeZone)}`;
}

// Native number pads don't have ":" or "-". The browser's time and date controls handle these themselves.
function timeInput(value: string): string {
  return IS_WEB ? value : value.replace(/\D/g, '').slice(0, 4).replace(/^(\d{2})(\d)/, '$1:$2');
}

function dateInput(value: string): string {
  return IS_WEB ? value : value.replace(/\D/g, '').slice(0, 8).replace(/^(\d{4})(\d)/, '$1-$2').replace(/^(\d{4}-\d{2})(\d)/, '$1-$2');
}

// ─── Weekly hours ─────────────────────────────────────────────────────────────

function MinutesField({ label, hint, value, error, disabled, onChange }: {
  label: string; hint: string; value: number; error?: string; disabled: boolean; onChange: (value: number) => void;
}) {
  const common = { label, required: true, error, disabled, value: value ? String(value) : '', onChange: (v: string) => onChange(Number(v)) };
  return IS_WEB
    ? <SelectField {...common} hint={hint} options={SLOT_OPTIONS} />
    : <TextField {...common} inputMode="numeric" maxLength={3} hint={`${hint} Enter 5–240 minutes in steps of 5.`} />;
}

function BlockRow({ day, index, block, issue, clinic, disabled, onChange, onRemove }: {
  day:      string;
  index:    number;
  block:    BlockDraft;
  issue?:   { startTime?: string; endTime?: string };
  clinic:   ClinicHours | null;
  disabled: boolean;
  onChange: (patch: Partial<BlockDraft>) => void;
  onRemove: () => void;
}) {
  const min = clinic ? hourLabel(clinic.openHour) : undefined;
  const max = clinic ? (clinic.closeHour >= 24 ? '23:55' : hourLabel(clinic.closeHour)) : undefined;
  return (
    <View style={styles.blockRow} role="group" aria-label={`${day} hours ${index + 1}`}>
      <View style={styles.timeCell}>
        <TimeField
          label="Start" value={block.startTime} onChange={value => onChange({ startTime: timeInput(value) })}
          stepMinutes={TIME_STEP_MINUTES} min={min} max={max} error={issue?.startTime} required disabled={disabled}
        />
      </View>
      <View style={styles.timeCell}>
        <TimeField
          label="End" value={block.endTime} onChange={value => onChange({ endTime: timeInput(value) })}
          stepMinutes={TIME_STEP_MINUTES} min={min} max={max} error={issue?.endTime} required disabled={disabled}
        />
      </View>
      <View style={styles.switchCell}>
        <SwitchField
          label="Bookable" value={block.isActive} onChange={value => onChange({ isActive: value })}
          description={block.isActive ? 'Open for appointments' : 'Reserved for other work'}
          disabled={disabled}
        />
      </View>
      <IconButton
        label={`Remove ${day} hours ${index + 1}`} icon="trash-outline" variant="secondary"
        onPress={onRemove} disabled={disabled} style={styles.removeBtn}
      />
    </View>
  );
}

function WeeklyHoursEditor({ availability, clinic, save, saving }: {
  availability: DoctorAvailability;
  clinic:       ClinicHours | null;
  save:         DoctorAvailabilityState['save'];
  saving:       boolean;
}) {
  const savedInterval = availability.slotMinutes || DEFAULT_SLOT_MINUTES;
  const savedDuration = availability.consultationMinutes || savedInterval;
  const [slotMinutes, setSlotMinutes] = useState(savedInterval);
  const [consultationMinutes, setConsultationMinutes] = useState(savedDuration);
  const [blocks, setBlocks] = useState<BlockDraft[]>(() => draftsOf(availability));
  // The stored template these drafts started from, to tell whether anything changed.
  const [baseline, setBaseline] = useState(() => requestKey(savedInterval, savedDuration, draftsOf(availability)));
  const [showIssues, setShowIssues] = useState(false);
  const [serverIssues, setServerIssues] = useState<AvailabilityIssues | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // A saved (or reloaded) template replaces the drafts.
  useEffect(() => {
    const drafts = draftsOf(availability);
    setSlotMinutes(savedInterval);
    setConsultationMinutes(savedDuration);
    setBlocks(drafts);
    setBaseline(requestKey(savedInterval, savedDuration, drafts));
    setShowIssues(false);
    setServerIssues(null);
    setFormError(null);
  }, [availability, savedDuration, savedInterval]);

  const localIssues = useMemo(() => blocks.length
    ? validateAvailability(slotMinutes, consultationMinutes, blocks, clinic)
    : NO_ISSUES, [slotMinutes, consultationMinutes, blocks, clinic]);
  const issues = mergeIssues(showIssues ? localIssues : NO_ISSUES, serverIssues);
  const dirty = requestKey(slotMinutes, consultationMinutes, blocks) !== baseline;
  const hadTemplate = availability.source === 'TEMPLATE';
  const noneBookable = blocks.length > 0 && blocks.every(b => !b.isActive);
  const hasEmptyWeekday = WEEKDAYS.some(({ day }) => day <= 5 && !blocks.some(b => b.dayOfWeek === day));

  function edited() {
    setServerIssues(null);
    setFormError(null);
    setSaved(false);
  }

  function changeBlock(id: string, patch: Partial<BlockDraft>) {
    edited();
    setBlocks(prev => prev.map(b => (b.id === id ? { ...b, ...patch } : b)));
  }

  function removeBlock(id: string) {
    edited();
    setBlocks(prev => prev.filter(b => b.id !== id));
  }

  function addBlock(day: number) {
    edited();
    setBlocks(prev => prev.concat(suggestBlock(prev, day, consultationMinutes, clinic) ?? newBlockDraft(day, '', '')));
  }

  function startWithClinicHours() {
    if (!clinic) return;
    edited();
    setBlocks(WEEKDAYS.filter(({ day }) => day <= 5 || clinic.allowWeekends)
      .map(({ day }) => newBlockDraft(day, hourLabel(clinic.openHour), timeOfMinutes(clinic.closeHour * 60))));
  }

  function splitBlock(block: BlockDraft, at: number) {
    edited();
    setBlocks(prev => prev.flatMap(b => b.id === block.id ? [
      { ...b, endTime: timeOfMinutes(at) },
      newBlockDraft(b.dayOfWeek, timeOfMinutes(at + 30), b.endTime, b.isActive),
    ] : [b]));
  }

  function discard() {
    const drafts = draftsOf(availability);
    setSlotMinutes(savedInterval);
    setConsultationMinutes(savedDuration);
    setBlocks(drafts);
    setShowIssues(false);
    edited();
  }

  async function submit() {
    setSaved(false);
    setServerIssues(null);
    setShowIssues(true);
    if (!localIssues.valid) {
      setFormError('Some hours need attention. Fix the highlighted fields, then save again.');
      return;
    }
    setFormError(null);
    if (hadTemplate && !blocks.length && !await confirmAction(
      'Restore clinic hours?',
      `Patients can book you during ${clinicHoursText(clinic)} again. This resets both timings to 30 minutes. Your time off stays in place.`,
      'Restore clinic hours',
    )) return;
    const { body, order } = blocks.length
      ? toAvailabilityRequest(slotMinutes, consultationMinutes, blocks)
      : toAvailabilityRequest(DEFAULT_SLOT_MINUTES, DEFAULT_SLOT_MINUTES, blocks);
    const result = await save(body);
    if (result.ok) {
      setSaved(true);
    } else if (result.error) {
      const mapped = availabilityServerIssues(result.error, order);
      setServerIssues(mapped.issues);
      setFormError(mapped.formMessage ?? 'These hours were not accepted. Fix the highlighted fields, then save again.');
    }
  }

  return (
    <SectionCard
      title="Weekly hours"
      subtitle={`Set your working periods in clinic time (${clinicZoneLabel(availability.timeZone)}). Turn off Bookable to reserve a period for other work.`}
    >
      {!hadTemplate && blocks.length === 0 && (
        <Banner tone="info" text={`Patients can book 30-minute visits during ${clinicHoursText(clinic)}. Add hours to customise your week and consultation length.`} />
      )}
      {hadTemplate && blocks.length === 0 && (
        <Banner tone="warning" text={`Saving an empty week restores ${clinicHoursText(clinic)} and 30-minute visits. To pause bookings instead, keep your hours and switch off Bookable.`} />
      )}
      {noneBookable && (
        <Banner tone="warning" text="None of these hours are bookable, so patients and caregivers cannot book you on any day." />
      )}
      {!clinic && (
        <Banner tone="info" text="Clinic opening hours could not be loaded. Hours outside them are refused when you save." />
      )}

      {blocks.length === 0 && clinic && clinic.closeHour > clinic.openHour && (
        <Button label="Start with clinic hours" icon="time-outline" variant="secondary" onPress={startWithClinicHours} disabled={saving} />
      )}
      {blocks.length > 0 && (
        <View style={styles.formRow}>
          <View style={styles.formCell}>
            <MinutesField
              label="Consultation length"
              hint="Default duration for new appointments."
              value={consultationMinutes}
              onChange={value => { edited(); setConsultationMinutes(value); }}
              error={issues.consultationMinutes}
              disabled={saving}
            />
          </View>
          <View style={styles.formCell}>
            <MinutesField
              label="Start interval"
              hint="How often a consultation can start. Overlapping times close once a visit is booked."
              value={slotMinutes}
              onChange={value => { edited(); setSlotMinutes(value); }}
              error={issues.slotMinutes}
              disabled={saving}
            />
          </View>
        </View>
      )}

      <View style={styles.days}>
        {WEEKDAYS.map(({ day, label }) => {
          const ofDay = blocksOfDay(blocks, day);
          const closed = !!clinic && !clinic.allowWeekends && day >= 6;
          const full = ofDay.length >= MAX_BLOCKS_PER_DAY;
          const splitAt = ofDay.length === 1 ? breakStart(ofDay[0], consultationMinutes) : null;
          return (
            <View key={day} style={styles.day} role="group" aria-label={`${label} hours`}>
              <View style={styles.dayHeader}>
                <Text style={styles.dayName} accessibilityRole="header" {...ariaLevel(3)}>{label}</Text>
                {ofDay.length === 0 && (
                  <Text style={styles.dayNote}>
                    {closed
                      ? 'The clinic is closed on weekends'
                      : blocks.length === 0 ? 'Clinic hours apply' : 'No appointments'}
                  </Text>
                )}
              </View>
              {ofDay.map((block, index) => (
                <BlockRow
                  key={block.id}
                  day={label}
                  index={index}
                  block={block}
                  issue={issues.blocks[block.id]}
                  clinic={clinic}
                  disabled={saving}
                  onChange={patch => changeBlock(block.id, patch)}
                  onRemove={() => removeBlock(block.id)}
                />
              ))}
              {!!issues.days[day] && (
                <Text style={styles.dayError} accessibilityRole="alert">{issues.days[day]}</Text>
              )}
              {!closed && (
                <View style={styles.formRow}>
                  {!full && (
                    <Button label="Add hours" accessibilityLabel={`Add hours on ${label}`} icon="add"
                      variant="ghost" size="sm" disabled={saving} onPress={() => addBlock(day)} />
                  )}
                  {splitAt !== null && (
                    <Button label="Add 30-minute break" accessibilityLabel={`Add 30-minute break on ${label} at ${timeOfMinutes(splitAt)}`}
                      icon="cafe-outline" variant="ghost" size="sm" disabled={saving} onPress={() => splitBlock(ofDay[0], splitAt)} />
                  )}
                  {ofDay.length > 0 && hasEmptyWeekday && (
                    <Button label="Copy to empty weekdays" accessibilityLabel={`Copy to empty weekdays from ${label}`}
                      icon="copy-outline" variant="ghost" size="sm" disabled={saving}
                      onPress={() => { edited(); setBlocks(prev => copyToEmptyWeekdays(prev, day)); }} />
                  )}
                </View>
              )}
              {full && <Text style={styles.dayNote}>A day can have at most {MAX_BLOCKS_PER_DAY} sets of hours.</Text>}
            </View>
          );
        })}
      </View>

      <FormError message={formError} />
      {saved && !dirty && <Banner tone="success" text="Weekly hours saved." onDismiss={() => setSaved(false)} />}

      <Text style={styles.note}>
        Changing your hours never changes or cancels appointments that are already booked.
      </Text>
      <View style={styles.actions}>
        {blocks.length > 0 && (
          <Button label="Restore clinic hours" icon="refresh-outline" variant="ghost" onPress={() => { edited(); setBlocks([]); }} disabled={saving} />
        )}
        <Button label="Discard changes" variant="secondary" onPress={discard} disabled={!dirty || saving} />
        <Button label="Save weekly hours" icon="save-outline" onPress={submit} loading={saving} disabled={!dirty} />
      </View>
    </SectionCard>
  );
}

// ─── Time off ─────────────────────────────────────────────────────────────────

const SERVER_FIELD: Record<string, keyof TimeOffFormValues> = { startsAt: 'startDate', endsAt: 'endDate', reason: 'reason' };

function AddTimeOffDialog({ open, submitting, onClose, onSubmit, timeZone }: {
  open:       boolean;
  timeZone:   string;
  submitting: boolean;
  onClose:    () => void;
  /** Resolves with the error of a refused request, or null when the range was added. */
  onSubmit:   (values: TimeOffFormValues) => Promise<ApiError | null>;
}) {
  const today = clinicToday(new Date(), timeZone);
  const { control, handleSubmit, watch, setError, getValues, setValue } = useForm<TimeOffFormValues>({
    resolver: zodResolver(timeOffSchema(timeZone)),
    defaultValues: { allDay: true, startDate: today, startTime: '09:00', endDate: today, endTime: '17:00', reason: '' },
  });
  const [formError, setFormError] = useState<string | null>(null);
  const allDay = watch('allDay');
  const startDate = watch('startDate');

  function leaveField(name: 'startDate' | 'endDate' | 'startTime' | 'endTime', label: string) {
    return (
      <Controller
        control={control}
        name={name}
        render={({ field, fieldState }) => {
          const props = {
            label, value: field.value, onBlur: field.onBlur, inputRef: field.ref,
            error: fieldState.error?.message, required: true, disabled: submitting,
          };
          if (name === 'startTime' || name === 'endTime') {
            return <TimeField {...props} onChange={v => field.onChange(timeInput(v))} />;
          }
          const changeDate = (v: string) => {
            const next = dateInput(v);
            if (name === 'startDate' && next.length === 10 && next > getValues('endDate')) {
              setValue('endDate', next, { shouldValidate: true });
            }
            field.onChange(next);
          };
          return <DateField {...props} onChange={changeDate} min={name === 'endDate' ? (startDate > today ? startDate : today) : undefined} />;
        }}
      />
    );
  }

  const submit = handleSubmit(async values => {
    setFormError(null);
    const error = await onSubmit(values);
    if (!error) return;
    // Rules checked in the service arrive as "<field>: <text>"; Bean Validation also fills fieldErrors.
    const fromList = Object.entries(error.fieldErrors ?? {}).find(([field]) => SERVER_FIELD[field]);
    const fromMessage = /^(startsAt|endsAt|reason):\s*(.+)$/.exec(error.message);
    const field = fromList ? fromList[0] : fromMessage?.[1];
    const text = fromList ? fromList[1] : fromMessage?.[2];
    if (field && text && SERVER_FIELD[field]) {
      setError(SERVER_FIELD[field], { type: 'server', message: text.charAt(0).toUpperCase() + text.slice(1) }, { shouldFocus: true });
    } else {
      setFormError(error.message);
    }
  });

  return (
    <Modal
      open={open}
      title="Add time off"
      onClose={onClose}
      dismissOnBackdrop={false}
      busy={submitting}
      footer={<FormActions submitLabel="Add time off" onSubmit={submit} onCancel={onClose} submitting={submitting} />}
    >
      <View style={styles.form}>
        <Text style={styles.note}>
          Time off blocks new appointments in clinic time ({clinicZoneLabel(timeZone)}). Existing bookings stay on your schedule.
        </Text>
        <SwitchField control={control} name="allDay" label="Whole days" description="Includes the first and last day" disabled={submitting} />
        <View style={styles.formRow}>
          <View style={styles.formCell}>
            {leaveField('startDate', 'First day')}
          </View>
          {!allDay && (
            <View style={styles.formCell}>
              {leaveField('startTime', 'From')}
            </View>
          )}
        </View>
        <View style={styles.formRow}>
          <View style={styles.formCell}>
            {leaveField('endDate', 'Last day')}
          </View>
          {!allDay && (
            <View style={styles.formCell}>
              {leaveField('endTime', 'Until')}
            </View>
          )}
        </View>
        <TextField
          control={control} name="reason" label="Reason"
          hint="Only you can see this note." maxLength={MAX_REASON_LENGTH} showCount multiline rows={2} disabled={submitting}
        />
        <FormError message={formError} />
      </View>
    </Modal>
  );
}

function TimeOffRow({ timeOff, timeZone, removing, onRemove, onViewSchedule }: {
  timeOff:         TimeOff;
  timeZone:        string;
  removing:        boolean;
  onRemove:        () => void;
  onViewSchedule?: () => void;
}) {
  const now = clinicNowLocal(new Date(), timeZone);
  const text = timeOffText(timeOff, timeZone);
  const state = timeOff.endsAt <= now
    ? { label: 'Past', tone: 'neutral' as const }
    : timeOff.startsAt <= now ? { label: 'Now', tone: 'info' as const } : { label: 'Upcoming', tone: 'success' as const };
  const conflicts = timeOff.conflictingAppointments;
  return (
    <View style={styles.timeOffRow}>
      <View style={styles.timeOffTop}>
        <View style={styles.timeOffText}>
          <Text style={styles.timeOffRange}>{text}</Text>
          {!!timeOff.reason && <Text style={styles.timeOffReason}>{timeOff.reason}</Text>}
          <StatusBadge label={state.label} tone={state.tone} />
        </View>
        <Button
          label="Remove" accessibilityLabel={`Remove time off ${text}`} icon="trash-outline"
          variant="secondary" size="sm" loading={removing} onPress={onRemove}
        />
      </View>
      {conflicts > 0 && timeOff.endsAt > now && (
        <Banner
          tone="warning"
          text={`${conflicts} appointment${conflicts === 1 ? ' overlaps' : 's overlap'} this time off. Review your schedule to reschedule or cancel ${conflicts === 1 ? 'it' : 'them'}.`}
          action={onViewSchedule ? { label: 'View schedule', onPress: onViewSchedule } : undefined}
        />
      )}
    </View>
  );
}

function TimeOffSection({ navigate, timeZone }: { navigate: SectionProps['navigate']; timeZone: string }) {
  const [includePast, setIncludePast] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  // Remounts the dialog on every open, so it starts from fresh values.
  const [formKey, setFormKey] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const timeOff = useDoctorTimeOff(includePast);
  const today = clinicToday(new Date(), timeZone);

  function openForm() {
    timeOff.beginForm();
    setNotice(null);
    setFormKey(k => k + 1);
    setFormOpen(true);
  }

  async function submit(values: TimeOffFormValues): Promise<ApiError | null> {
    const body = toTimeOffRequest(values);
    if (!body) return { status: 0, message: 'Choose the first and the last day.' };
    const result = await timeOff.add(body);
    if (!result.ok) return result.error ?? { status: 0, message: 'The time off is still being added. Please wait a moment.' };
    setFormOpen(false);
    const n = result.data.conflictingAppointments;
    setNotice(n > 0
      ? { tone: 'warning', text: `Time off added. ${n} overlapping appointment${n === 1 ? ' remains' : 's remain'} booked.` }
      : { tone: 'success', text: 'Time off added.' });
    return null;
  }

  async function remove(row: TimeOff) {
    const text = timeOffText(row, timeZone);
    const ok = await confirmAction('Remove time off', `${text}\n\nAny free hours in this period will reopen for bookings.`, 'Remove', true);
    if (!ok) return;
    const result = await timeOff.remove(row.timeOffId);
    if (result.ok) setNotice({ tone: 'success', text: 'Time off removed.' });
    else if (result.error) setNotice({ tone: 'danger', text: result.error.message });
  }

  return (
    <SectionCard
      title="Time off"
      subtitle={`Record whole days of leave or part of a day in clinic time (${clinicZoneLabel(timeZone)}).`}
      action={<Button label="Add time off" icon="add" size="sm" onPress={openForm} />}
    >
      {!!notice && <Banner tone={notice.tone} text={notice.text} onDismiss={() => setNotice(null)} />}
      <PagedList
        state={timeOff.list}
        label="Time off"
        keyOf={row => row.timeOffId}
        header={(
          <SwitchField
            label="Show past time off" value={includePast} onChange={setIncludePast}
            description="Include periods that have already ended"
          />
        )}
        empty={{
          icon: 'airplane-outline',
          title: includePast ? 'No time off recorded' : 'No time off planned',
          sub: 'Add time off to stop patients booking you while you are away.',
        }}
        renderItem={row => (
          <TimeOffRow
            timeOff={row}
            timeZone={timeZone}
            removing={timeOff.removingId === row.timeOffId}
            onRemove={() => { void remove(row); }}
            onViewSchedule={() => navigate('schedule', {
              date: row.startsAt.slice(0, 10) < today ? today : row.startsAt.slice(0, 10),
              tab: (isWholeDays(row) ? lastWholeDay(row.endsAt) : row.endsAt.slice(0, 10)) !== row.startsAt.slice(0, 10) ? 'week' : undefined,
            })}
          />
        )}
      />
      <AddTimeOffDialog key={formKey} timeZone={timeZone} open={formOpen} submitting={timeOff.adding} onClose={() => setFormOpen(false)} onSubmit={submit} />
    </SectionCard>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────

const TABS = [{ key: 'weekly', label: 'Weekly hours' }, { key: 'time-off', label: 'Time off' }] as const;

/** Shared by the web dashboard and the native schedule. Switching tabs keeps unsaved hours intact. */
export default function DoctorWebAvailability(props: Partial<SectionProps> = {}) {
  const nav = useSectionNav();
  const navigate = props.navigate ?? nav.navigate;
  const state = useDoctorAvailability();
  const [nativeTab, setNativeTab] = useState<'weekly' | 'time-off'>('weekly');
  const tab = IS_WEB ? (nav.params.tab === 'time-off' ? 'time-off' : 'weekly') : nativeTab;

  let body;
  if (state.loading) {
    body = <LoadingView label="Loading your availability…" />;
  } else if (state.errorStatus === 403) {
    body = <NoAccessView message="Availability is set by doctors for their own calendar." />;
  } else if (!state.availability) {
    body = <ErrorView message={state.error ?? 'Could not load your availability. Please try again.'} onRetry={state.refetch} />;
  } else {
    body = (
      <>
        {!!state.error && <Banner tone="danger" text={state.error} action={{ label: 'Retry', onPress: state.refetch }} />}
        <Tabs
          label="Availability settings" tabs={TABS} active={tab}
          onChange={next => IS_WEB ? nav.setParams({ tab: next }) : setNativeTab(next)}
        />
        <View style={tab === 'weekly' ? undefined : styles.hidden}>
          <WeeklyHoursEditor availability={state.availability} clinic={state.clinic} save={state.save} saving={state.saving} />
        </View>
        {tab === 'time-off' && <TimeOffSection navigate={navigate} timeZone={state.availability.timeZone} />}
      </>
    );
  }

  return (
    <Screen
      title="Availability"
      subtitle="Set the hours patients can book you in and block time when you are away"
      theme={props.theme}
      role="doctor"
    >
      {body}
    </Screen>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  hidden:    { display: 'none' },
  note:      { fontSize: fontSize.sm, color: colors.textMuted, lineHeight: 19 },

  days:      { gap: space.md },
  day: {
    gap: space.sm, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    backgroundColor: colors.bg, minWidth: 0,
  },
  dayHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: space.md, rowGap: 2 },
  dayName:   { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  dayNote:   { fontSize: fontSize.sm, color: colors.textMuted },
  dayError:  { fontSize: fontSize.sm, color: colors.danger, fontWeight: '500' },

  blockRow: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: space.md,
    padding: space.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
  },
  timeCell:   { flexGrow: 1, flexShrink: 1, flexBasis: 130, minWidth: 120, maxWidth: 220 },
  switchCell: { flexGrow: 2, flexShrink: 1, flexBasis: 200, minWidth: 0 },
  removeBtn:  { marginTop: 22 },

  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },

  form:     { gap: space.md },
  formRow:  { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  formCell: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0 },

  timeOffRow: {
    gap: space.sm, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    backgroundColor: colors.surface, minWidth: 0,
  },
  timeOffTop:    { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.sm },
  timeOffText:   { flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0, gap: 4 },
  timeOffRange:  { fontSize: fontSize.md, fontWeight: '600', color: colors.text },
  timeOffReason: { fontSize: fontSize.sm, color: colors.textMuted },
});
