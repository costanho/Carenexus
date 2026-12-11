import { Ionicons } from '@expo/vector-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  KeyboardAvoidingView, Platform, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { goBackOr } from '../../shared/navigation';
import { AppointmentSlots, availableClinicSlots } from '../../shared/appointment-slots';
import { z } from 'zod';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useAction } from '@/hooks/use-action';
import { useBookingRules, useDoctorSlots } from '@/hooks/use-doctor-slots';
import { doctorInitial, tidyDoctorName, useDoctors } from '@/hooks/use-doctors';
import { invalidateAppointments } from '@/hooks/use-appointments';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { createAppointment } from '@/lib/appointments/api';
import { bookingFailureKind, bookingWindow, dayClosedReason, durationOptions, formatLongDate } from '@/lib/appointments/rules';
import type { BookingRules, CreateAppointmentBody } from '@/lib/appointments/types';
import { clinicToday } from '@/lib/time/clinic';
import { APPOINTMENT_LIMITS, PHONE_PATTERN } from '@/lib/validation/appointment';

const TEAL   = '#0F766E';
const INDIGO = '#4F46E5';
const WHITE  = '#FFFFFF';
const TEXT   = '#111827';
const GRAY   = '#6B7280';
const GRAY2  = '#6B7280';
const BORDER = '#E5E7EB';
const BG     = '#F9FAFB';
const RED    = '#B91C1C';
const GREEN  = '#047857';

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_LABELS  = ['Su','Mo','Tu','We','Th','Fr','Sa'];

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];
type ApptType = 'IN_PERSON' | 'VIDEO' | 'PHONE';

const appointmentSchema = z.object({
  doctor_id:        z.string().min(1, 'Please select a doctor'),
  scheduled_date:   z.string().min(1, 'Please select a date'),
  scheduled_time:   z.string().min(1, 'Please select a time'),
  duration_minutes: z.string().min(1, 'Please select a duration'),
  type:             z.enum(['IN_PERSON', 'VIDEO', 'PHONE']),
  reason_for_visit: z.string().trim().min(5, 'Please describe the reason (min 5 characters)').max(APPOINTMENT_LIMITS.reasonMaxLength),
  notes:            z.string().max(APPOINTMENT_LIMITS.notesMaxLength),
  contact_phone:    z.string().trim(),
}).superRefine((data, context) => {
  const phone = data.contact_phone;
  if (data.type === 'PHONE' && phone && (phone.length > APPOINTMENT_LIMITS.contactPhoneMaxLength || !PHONE_PATTERN.test(phone))) {
    context.addIssue({ code: 'custom', path: ['contact_phone'], message: 'Enter a valid phone number' });
  }
});

type AppointmentFormData = z.infer<typeof appointmentSchema>;

const APPT_TYPES: { value: ApptType; label: string; icon: IoniconsName; color: string; bg: string }[] = [
  { value: 'IN_PERSON', label: 'In Person',  icon: 'business-outline', color: TEAL,   bg: '#E6F4F1' },
  { value: 'VIDEO',     label: 'Video',      icon: 'videocam-outline', color: INDIGO, bg: '#EEF2FF' },
  { value: 'PHONE',     label: 'Phone',      icon: 'call-outline',     color: GREEN,  bg: '#F0FDF4' },
];

// ─── CalendarPicker ──────────────────────────────────────────────────────────

export function CalendarPicker({
  value, onChange, s, rules, disabled,
}: {
  value: string;
  onChange: (date: string) => void;
  s: (n: number) => number;
  rules: BookingRules;
  disabled?: boolean;
}) {
  const today = clinicToday(new Date(), rules.timeZone);
  const { lastDay } = bookingWindow(rules, today);
  const initial = value || today;
  const [viewYear, setViewYear] = useState(() => Number(initial.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(initial.slice(5, 7)) - 1);

  function dateFor(day: number) {
    return `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const month = dateFor(1).slice(0, 7);
  const isPrevDisabled = disabled || month <= today.slice(0, 7);
  const isNextDisabled = disabled || month >= lastDay.slice(0, 7);

  function moveMonth(step: number) {
    const next = new Date(Date.UTC(viewYear, viewMonth + step, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  }

  const firstDay = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <View style={{ gap: s(10) }}>
      {/* Month navigation */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <TouchableOpacity
          onPress={() => moveMonth(-1)}
          disabled={isPrevDisabled}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          accessibilityState={{ disabled: isPrevDisabled }}
          style={[
            styles.calNavBtn,
            { width: s(32), height: s(32), borderRadius: s(8) },
            isPrevDisabled && { opacity: 0.3 },
          ]}
        >
          <Ionicons name="chevron-back" size={s(16)} color={TEXT} />
        </TouchableOpacity>
        <Text style={[styles.calMonthLabel, { fontSize: s(14) }]}>
          {MONTH_NAMES[viewMonth]} {viewYear}
        </Text>
        <TouchableOpacity
          onPress={() => moveMonth(1)}
          disabled={isNextDisabled}
          accessibilityState={{ disabled: isNextDisabled }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          style={[styles.calNavBtn, { width: s(32), height: s(32), borderRadius: s(8) }, isNextDisabled && { opacity: 0.3 }]}
        >
          <Ionicons name="chevron-forward" size={s(16)} color={TEXT} />
        </TouchableOpacity>
      </View>

      {/* Day-of-week headers */}
      <View style={{ flexDirection: 'row' }}>
        {DAY_LABELS.map(d => (
          <View key={d} style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[styles.calDayHeader, { fontSize: s(10) }]}>{d}</Text>
          </View>
        ))}
      </View>

      {/* Grid */}
      <View style={{ gap: s(4) }}>
        {Array.from({ length: cells.length / 7 }, (_, row) => (
          <View key={row} style={{ flexDirection: 'row' }}>
            {cells.slice(row * 7, row * 7 + 7).map((day, col) => {
              if (!day) return <View key={col} style={{ flex: 1 }} />;
              const date = dateFor(day);
              const unavailable = !!disabled || dayClosedReason(date, rules, today) !== null;
              const selected = date === value;
              const todayDay = date === today;
              return (
                <View key={col} style={{ flex: 1, alignItems: 'center' }}>
                  <TouchableOpacity
                    onPress={() => onChange(date)}
                    disabled={unavailable}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={formatLongDate(date)}
                    accessibilityState={{ disabled: unavailable, selected }}
                    style={[
                      styles.calDayCircle,
                      { width: s(32), height: s(32), borderRadius: s(16) },
                      selected && { backgroundColor: TEAL },
                      !selected && todayDay && { borderWidth: 1.5, borderColor: TEAL },
                    ]}
                  >
                    <Text
                      style={[
                        styles.calDayText,
                        { fontSize: s(12) },
                        unavailable && { color: '#D1D5DB' },
                        todayDay && !selected && { color: TEAL, fontWeight: '700' },
                        selected && { color: WHITE, fontWeight: '700' },
                      ]}
                    >
                      {day}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        ))}
      </View>

      {/* Selected date display */}
      {value ? (
        <View style={[styles.calSelectedRow, { borderRadius: s(8), padding: s(8), gap: s(6) }]}>
          <Ionicons name="calendar" size={s(13)} color={TEAL} />
          <Text style={[styles.calSelectedText, { fontSize: s(12) }]}>{value}</Text>
        </View>
      ) : (
        <Text style={[styles.calHint, { fontSize: s(11) }]}>Tap a date to select</Text>
      )}
    </View>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function PatientMobileAppointment({ onBack }: { onBack?: () => void }) {
  const router  = useRouter();
  const insets  = useSafeAreaInsets();
  const goBack  = onBack ?? (() => goBackOr(router, '/dashboard/patient/appointments/status'));
  const { width, height } = useWindowDimensions();
  const { user } = useCurrentUser();
  const { doctors, loading: doctorsLoading, error: doctorsError, refetch: refetchDoctors } = useDoctors();

  const s  = (n: number) => Math.round(n * (width  / 390));
  const sh = (n: number) => Math.round(n * (height / 844));

  const [success, setSuccess]             = useState(false);
  const [authError, setAuthError]         = useState('');
  const [doctorSearch, setDoctorSearch]   = useState('');
  const [doctorsExpanded, setDoctorsExpanded] = useState(false);

  const { control, handleSubmit, watch, setValue, setError, formState: { errors } } = useForm<AppointmentFormData>({
    resolver: zodResolver(appointmentSchema),
    defaultValues: {
      doctor_id: '', scheduled_date: '', scheduled_time: '',
      duration_minutes: '30', type: 'IN_PERSON',
      reason_for_visit: '', notes: '', contact_phone: '',
    },
  });

  const watchedDoctor = watch('doctor_id');
  const watchedDate   = watch('scheduled_date');
  const watchedType   = watch('type');
  const selectedDoctor = doctors.find(d => d.doctor_system_id === watchedDoctor);
  const rulesState = useBookingRules();
  const { rules } = rulesState;
  const rulesReady = rulesState.loaded && !rulesState.error;
  const today = clinicToday(new Date(), rules.timeZone);
  const durations = durationOptions(rules);
  const chosenDuration = Number(watch('duration_minutes'));
  const duration = durations.includes(chosenDuration) ? chosenDuration : durations[0];
  const dateError = watchedDate ? dayClosedReason(watchedDate, rules, today) : null;
  const slots = useDoctorSlots({
    doctorSystemId: watchedDoctor,
    date: rulesReady && !dateError ? watchedDate : null,
    durationMinutes: duration,
  });
  const videoAvailable = rulesReady && rules.videoCallsAvailable === true;
  const bookingKey = useIdempotencyKey();
  const lastBody = useRef('');
  const booking = useAction((body: CreateAppointmentBody) => {
    const fingerprint = JSON.stringify(body);
    if (lastBody.current !== fingerprint) bookingKey.renew();
    lastBody.current = fingerprint;
    return createAppointment(body, bookingKey.current());
  }, { errorMessage: 'Failed to book appointment. Please try again.' });
  const loading = booking.pending;

  const activeDoctors = doctors.filter(d => d.is_active === 1);
  const filteredDoctors = doctorSearch.trim()
    ? activeDoctors.filter(d =>
        d.full_name.toLowerCase().includes(doctorSearch.toLowerCase()) ||
        (d.specialization ?? '').toLowerCase().includes(doctorSearch.toLowerCase())
      )
    : activeDoctors;
  const visibleDoctors = doctorsExpanded ? filteredDoctors : filteredDoctors.slice(0, 3);

  async function onSubmit(data: AppointmentFormData) {
    setAuthError('');
    if (!user?.system_id) {
      setAuthError('We could not load your account. Please go back and try again.');
      return;
    }
    if (!rulesReady) {
      setAuthError('Wait for clinic booking rules to load before booking.');
      return;
    }
    if (data.type === 'VIDEO' && !videoAvailable) {
      setAuthError('Video appointments are unavailable. Choose another appointment type.');
      return;
    }
    if (!availableClinicSlots(slots).some(slot => slot.start === data.scheduled_time)) {
      setError('scheduled_time', { message: 'Choose a currently available time.' });
      return;
    }
    const result = await booking.run({
      patientSystemId: user.system_id,
      doctorSystemId: data.doctor_id,
      facilityId: null,
      scheduledAt: data.scheduled_time,
      durationMinutes: duration,
      type: data.type,
      reasonForVisit: data.reason_for_visit,
      notes: data.notes.trim() || null,
      contactPhone: data.type === 'PHONE' ? data.contact_phone || null : null,
    });
    if (result.ok) {
      bookingKey.renew();
      setSuccess(true);
      // Refresh the shared list so the dashboard and My Appointments show the new booking straight away.
      invalidateAppointments().catch(() => { /* each screen refetches on its own failure path */ });
      return;
    }
    if (!result.error) return;
    const kind = bookingFailureKind(result.error);
    if (kind === 'SLOT_UNAVAILABLE') {
      setValue('scheduled_time', '');
      setError('scheduled_time', { message: result.error.message });
      slots.refetch();
    } else if (kind === 'VIDEO_UNAVAILABLE') {
      setValue('type', 'IN_PERSON');
      rulesState.refetch();
      setAuthError(result.error.message);
    } else if (kind === 'CONTACT_PHONE_REQUIRED') {
      setError('contact_phone', { message: result.error.message });
    } else {
      setAuthError(result.error.message);
    }
  }

  if (success) {
    return (
      <View style={[styles.successScreen, { paddingTop: insets.top }]}>
        <Ionicons name="checkmark-circle" size={s(72)} color={TEAL} />
        <Text style={[styles.successTitle, { fontSize: s(22) }]}>Booked!</Text>
        <Text style={[styles.successSub, { fontSize: s(13) }]}>
          Appointment with {selectedDoctor?.full_name ?? 'your doctor'} has been scheduled.
        </Text>
        <TouchableOpacity
          style={[styles.successBtn, { borderRadius: s(12), paddingVertical: s(14), paddingHorizontal: s(32) }]}
          onPress={goBack}
          activeOpacity={0.85}
          accessibilityRole="button"
        >
          <Text style={[styles.successBtnText, { fontSize: s(15) }]}>Done</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar style="light" />
      {/* Header */}
      <View style={[styles.header, {
        paddingTop:        insets.top + sh(12),
        paddingBottom:     sh(18),
        paddingHorizontal: s(16),
        gap:               s(10),
      }]}>
        <TouchableOpacity
          style={[styles.headerBack, { width: s(34), height: s(34), borderRadius: s(17) }]}
          onPress={goBack}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back-outline" size={s(18)} color={WHITE} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { fontSize: s(18) }]} accessibilityRole="header" numberOfLines={1}>Book Appointment</Text>
          <Text style={[styles.headerSub, { fontSize: s(11) }]}>Schedule with your healthcare provider</Text>
        </View>
        <View style={[styles.headerIcon, { width: s(36), height: s(36), borderRadius: s(18) }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Ionicons name="calendar-outline" size={s(18)} color={TEAL} />
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, {
          padding: s(16),
          paddingBottom: insets.bottom + sh(32),
          gap: s(20),
        }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {rulesState.error ? (
          <View style={[styles.errorBanner, { borderRadius: s(8), padding: s(10), gap: s(8) }]} accessibilityRole="alert">
            <Text style={[styles.errorText, { flex: 1 }]}>{rulesState.error}</Text>
            <TouchableOpacity onPress={rulesState.refetch} accessibilityRole="button" accessibilityLabel="Retry booking rules">
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : rulesState.loading ? (
          <Text style={{ color: GRAY }} accessibilityLiveRegion="polite">Loading booking rules…</Text>
        ) : null}
        {/* Appointment type */}
        <View>
          <Text style={[styles.sectionTitle, { fontSize: s(12), marginBottom: s(10) }]}>Appointment Type</Text>
          <Controller control={control} name="type"
            render={({ field: { onChange, value } }) => (
              <View style={[styles.typeRow, { gap: s(8) }]}>
                {APPT_TYPES.filter(t => t.value !== 'VIDEO' || videoAvailable).map(t => {
                  const on = value === t.value;
                  return (
                    <TouchableOpacity
                      key={t.value}
                      style={[
                        styles.typeCard,
                        { borderRadius: s(10), paddingVertical: s(10), gap: s(4) },
                        on && { borderColor: t.color, backgroundColor: t.bg },
                      ]}
                      onPress={() => onChange(t.value)}
                      disabled={loading}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.label} appointment`}
                      accessibilityState={{ selected: on }}
                    >
                      {on && (
                        <View style={[styles.typeCheck, { backgroundColor: t.color, width: s(16), height: s(16), borderRadius: s(8) }]}>
                          <Ionicons name="checkmark" size={s(9)} color={WHITE} />
                        </View>
                      )}
                      <Ionicons name={t.icon} size={s(20)} color={on ? t.color : GRAY} />
                      <Text style={[styles.typeLabel, { fontSize: s(11) }, on && { color: t.color, fontWeight: '700' }]}>{t.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          />
          {watchedType === 'VIDEO' && videoAvailable && (
            <Text style={{ color: GRAY, marginTop: s(8) }}>Join video appointments from the CareNexus website.</Text>
          )}
        </View>

        {/* Doctor */}
        <View>
          <Text style={[styles.sectionTitle, { fontSize: s(12), marginBottom: s(10) }]}>Select Doctor</Text>

          <View style={[styles.inputRow, { borderRadius: s(10), paddingHorizontal: s(12), paddingVertical: s(10), marginBottom: s(10) }]}>
            <Ionicons name="search-outline" size={s(15)} color={GRAY} style={{ marginRight: s(8) }} />
            <TextInput
              style={[styles.input, { fontSize: s(13) }]}
              placeholder="Search by name or specialization…"
              placeholderTextColor={GRAY}
              accessibilityLabel="Search doctors"
              value={doctorSearch}
              onChangeText={t => { setDoctorSearch(t); setDoctorsExpanded(false); }}
              autoCorrect={false}
            />
            {doctorSearch.length > 0 && (
              <TouchableOpacity
                onPress={() => setDoctorSearch('')}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Clear doctor search"
              >
                <Ionicons name="close-circle" size={s(15)} color={GRAY} />
              </TouchableOpacity>
            )}
          </View>

          {doctorsLoading ? (
            <Text style={{ color: GRAY, fontSize: s(13) }}>Loading doctors…</Text>
          ) : doctorsError ? (
            <View style={[styles.errorBanner, { borderRadius: s(8), padding: s(10), gap: s(8) }]}>
              <Ionicons name="alert-circle-outline" size={s(14)} color={RED} />
              <Text style={[styles.errorText, { fontSize: s(12), flex: 1 }]}>Could not load doctors.</Text>
              <TouchableOpacity onPress={refetchDoctors} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Retry loading doctors" hitSlop={8}>
                <Text style={[styles.errorText, { fontSize: s(12), fontWeight: '700', textDecorationLine: 'underline' }]}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : activeDoctors.length === 0 ? (
            <Text style={{ color: GRAY, fontSize: s(13) }}>No doctors are available for booking right now.</Text>
          ) : filteredDoctors.length === 0 ? (
            <Text style={{ color: GRAY, fontSize: s(13) }}>No doctors match your search.</Text>
          ) : (
            <>
              <Controller control={control} name="doctor_id"
                render={({ field: { onChange, value } }) => (
                  <View style={{ gap: s(8) }}>
                    {visibleDoctors.map(d => {
                      const id = d.doctor_system_id;
                      const on = value === id;
                      return (
                        <TouchableOpacity
                          key={id}
                          style={[
                            styles.doctorCard,
                            { borderRadius: s(12), padding: s(12), gap: s(10) },
                            on && styles.doctorCardActive,
                          ]}
                          onPress={() => {
                            if (id !== value) setValue('scheduled_time', '');
                            onChange(id);
                          }}
                          disabled={loading}
                          activeOpacity={0.8}
                          accessibilityRole="radio"
                          accessibilityLabel={`${tidyDoctorName(d.full_name)}${d.specialization ? `, ${d.specialization}` : ''}`}
                          accessibilityState={{ selected: on, checked: on }}
                        >
                          <View style={[styles.doctorAvatar, { width: s(40), height: s(40), borderRadius: s(20) }]}>
                            <Text style={[styles.doctorAvatarText, { fontSize: s(16) }]}>{doctorInitial(d.full_name)}</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.doctorName, { fontSize: s(13) }, on && { color: TEAL }]} numberOfLines={2}>{tidyDoctorName(d.full_name)}</Text>
                            <Text style={[styles.doctorSpec, { fontSize: s(11) }]}>{d.specialization ?? ''}</Text>
                          </View>
                          {on && <Ionicons name="checkmark-circle" size={s(20)} color={TEAL} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              />
              {filteredDoctors.length > 3 && (
                <TouchableOpacity
                  style={[styles.expandBtn, { borderRadius: s(10), paddingVertical: s(10), marginTop: s(8), gap: s(6) }]}
                  onPress={() => setDoctorsExpanded(e => !e)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: doctorsExpanded }}
                >
                  <Text style={[styles.expandBtnText, { fontSize: s(13) }]}>
                    {doctorsExpanded
                      ? 'Show less'
                      : `Show ${filteredDoctors.length - 3} more doctor${filteredDoctors.length - 3 > 1 ? 's' : ''}`}
                  </Text>
                  <Ionicons name={doctorsExpanded ? 'chevron-up' : 'chevron-down'} size={s(14)} color={TEAL} />
                </TouchableOpacity>
              )}
            </>
          )}
          {!!errors.doctor_id && <FieldError message={errors.doctor_id.message} s={s} />}
        </View>

        {/* Date & Time — stacked vertically on mobile */}
        <View style={{ gap: s(16) }}>
          <Text style={[styles.sectionTitle, { fontSize: s(12) }]}>Date &amp; Time</Text>

          {/* Calendar */}
          <View style={[styles.pickerCard, { borderRadius: s(12), padding: s(14) }]}>
            <View style={[styles.pickerCardHeader, { marginBottom: s(12), gap: s(8) }]}>
              <Ionicons name="calendar-outline" size={s(15)} color={TEAL} />
              <Text style={[styles.pickerCardTitle, { fontSize: s(13) }]}>Select Date</Text>
            </View>
            <Controller control={control} name="scheduled_date"
              render={({ field: { onChange, value } }) => (
                <CalendarPicker
                  key={rules.timeZone}
                  value={value}
                  onChange={date => {
                    if (date !== value) setValue('scheduled_time', '');
                    onChange(date);
                  }}
                  rules={rules}
                  disabled={!rulesReady || loading}
                  s={s}
                />
              )}
            />
            {!!errors.scheduled_date && <FieldError message={errors.scheduled_date.message} s={s} />}
            {dateError && <FieldError message={dateError} s={s} />}
          </View>

          {/* Time */}
          <View style={[styles.pickerCard, { borderRadius: s(12), padding: s(14) }]}>
            <View style={[styles.pickerCardHeader, { marginBottom: s(12), gap: s(8) }]}>
              <Ionicons name="time-outline" size={s(15)} color={TEAL} />
              <Text style={[styles.pickerCardTitle, { fontSize: s(13) }]}>Available Times</Text>
            </View>
            <Controller control={control} name="scheduled_time"
              render={({ field: { onChange, value } }) => (
                <AppointmentSlots
                  state={slots}
                  value={value}
                  onChange={onChange}
                  timeZone={rules.timeZone}
                  disabled={loading}
                />
              )}
            />
            {!!errors.scheduled_time && <FieldError message={errors.scheduled_time.message} s={s} />}
          </View>
        </View>

        {/* Duration */}
        <View>
          <Text style={[styles.sectionTitle, { fontSize: s(12), marginBottom: s(10) }]}>Duration</Text>
          <Controller control={control} name="duration_minutes"
            render={({ field: { onChange } }) => (
              <View style={[styles.twoCol, { gap: s(8) }]}>
                {durations.map(minutes => {
                  const on = duration === minutes;
                  return (
                    <TouchableOpacity
                      key={minutes}
                      style={[
                        styles.durationBtn,
                        { flex: 1, borderRadius: s(10), paddingVertical: s(10) },
                        on && styles.durationBtnActive,
                      ]}
                      onPress={() => {
                        if (!on) setValue('scheduled_time', '');
                        onChange(String(minutes));
                      }}
                      disabled={loading || !rulesReady}
                      activeOpacity={0.8}
                      accessibilityRole="radio"
                      accessibilityLabel={`${minutes} minutes`}
                      accessibilityState={{ checked: on }}
                    >
                      <Text style={[styles.durationLabel, { fontSize: s(12) }, on && styles.durationLabelActive]}>{minutes} min</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          />
        </View>

        {watchedType === 'PHONE' && (
          <View style={{ gap: s(8) }}>
            <Text style={[styles.sectionTitle, { fontSize: s(12) }]}>Contact phone</Text>
            <Controller control={control} name="contact_phone"
              render={({ field: { onChange, value } }) => (
                <TextInput
                  style={[styles.inputRow, { borderRadius: s(10), padding: s(12), fontSize: s(14) }]}
                  value={value}
                  onChangeText={onChange}
                  accessibilityLabel="Contact phone"
                  placeholder="Use number on file"
                  keyboardType="phone-pad"
                  maxLength={APPOINTMENT_LIMITS.contactPhoneMaxLength}
                  editable={!loading}
                />
              )}
            />
            <FieldError message={errors.contact_phone?.message} s={s} />
          </View>
        )}

        {/* Reason */}
        <View>
          <Text style={[styles.sectionTitle, { fontSize: s(12), marginBottom: s(10) }]}>Reason for Visit</Text>
          <Controller control={control} name="reason_for_visit"
            render={({ field: { onChange, value } }) => (
              <TextInput
                style={[styles.textarea, { borderRadius: s(10), padding: s(12), fontSize: s(13) }, !!errors.reason_for_visit && styles.inputRowError]}
                placeholder="Describe your symptoms or reason for the appointment..."
                placeholderTextColor={GRAY}
                value={value}
                onChangeText={onChange}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
                autoCorrect={false}
              />
            )}
          />
          {!!errors.reason_for_visit && <FieldError message={errors.reason_for_visit.message} s={s} />}
        </View>

        {/* Notes */}
        <View>
          <Text style={[styles.sectionTitle, { fontSize: s(12), marginBottom: s(10) }]}>
            Notes <Text style={{ fontWeight: '400', color: GRAY }}>(optional)</Text>
          </Text>
          <Controller control={control} name="notes"
            render={({ field: { onChange, value } }) => (
              <TextInput
                style={[styles.textarea, { borderRadius: s(10), padding: s(12), fontSize: s(13) }]}
                placeholder="Any additional information for the doctor..."
                placeholderTextColor={GRAY}
                value={value ?? ''}
                onChangeText={onChange}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                autoCorrect={false}
              />
            )}
          />
        </View>

        {/* Error */}
        {!!authError && (
          <View style={[styles.errorBanner, { borderRadius: s(8), padding: s(10), gap: s(8) }]}>
            <Ionicons name="alert-circle-outline" size={s(14)} color={RED} />
            <Text style={[styles.errorText, { fontSize: s(12), flex: 1 }]}>{authError}</Text>
          </View>
        )}

        {/* Submit */}
        <TouchableOpacity
          style={[styles.submitBtn, {
            borderRadius: s(12), paddingVertical: s(15), gap: s(8),
            opacity: loading || !rulesReady ? 0.7 : 1,
          }]}
          onPress={handleSubmit(onSubmit)}
          activeOpacity={0.85}
          disabled={loading || !rulesReady}
          accessibilityRole="button"
          accessibilityState={{ disabled: loading || !rulesReady }}
        >
          <Ionicons name="calendar-outline" size={s(18)} color={WHITE} />
          <Text style={[styles.submitText, { fontSize: s(15) }]}>
            {loading ? 'Booking…' : 'Book Appointment'}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function FieldError({ message, s }: { message?: string; s: (n: number) => number }) {
  if (!message) return null;
  return (
    <View style={[styles.fieldError, { gap: s(4), marginTop: s(4) }]}>
      <Ionicons name="alert-circle-outline" size={s(12)} color={RED} />
      <Text style={[styles.fieldErrorText, { fontSize: s(11) }]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen:  { flex: 1, backgroundColor: BG },

  header:      { backgroundColor: TEAL, flexDirection: 'row', alignItems: 'center' },
  headerBack:  { backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontWeight: '800', color: WHITE },
  headerSub:   { color: 'rgba(255,255,255,0.8)', marginTop: 2 },
  headerIcon:  { backgroundColor: WHITE, alignItems: 'center', justifyContent: 'center' },

  scroll:        { flex: 1 },
  scrollContent: { flexGrow: 1 },

  sectionTitle: { fontWeight: '700', color: TEXT },
  label:        { fontWeight: '600', color: TEXT },

  typeRow:  { flexDirection: 'row' },
  typeCard: { flex: 1, alignItems: 'center', borderWidth: 1.5, borderColor: BORDER, position: 'relative' },
  typeCheck:{ position: 'absolute', top: -6, right: -6, alignItems: 'center', justifyContent: 'center' },
  typeLabel:{ color: GRAY, textAlign: 'center' },

  expandBtn:        { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: TEAL, backgroundColor: '#E6F4F1' },
  expandBtnText:    { fontWeight: '600', color: TEAL },
  doctorCard:       { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BORDER, backgroundColor: WHITE },
  doctorCardActive: { borderColor: TEAL, backgroundColor: '#E6F4F1' },
  doctorAvatar:     { backgroundColor: '#E6F4F1', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: BORDER },
  doctorAvatarText: { fontWeight: '700', color: TEAL },
  doctorName:       { fontWeight: '600', color: TEXT },
  doctorSpec:       { color: GRAY, marginTop: 2 },

  twoCol: { flexDirection: 'row' },

  inputRow:      { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BORDER, backgroundColor: WHITE },
  inputRowError: { borderColor: RED },
  input:         { flex: 1, color: TEXT },

  // Picker cards
  pickerCard:       { borderWidth: 1.5, borderColor: BORDER, backgroundColor: WHITE },
  pickerCardHeader: { flexDirection: 'row', alignItems: 'center' },
  pickerCardTitle:  { fontWeight: '700', color: TEXT },

  // Calendar
  calNavBtn:      { alignItems: 'center', justifyContent: 'center', backgroundColor: BG, borderWidth: 1, borderColor: BORDER },
  calMonthLabel:  { fontWeight: '700', color: TEXT },
  calDayHeader:   { fontWeight: '600', color: GRAY2 },
  calDayCircle:   { alignItems: 'center', justifyContent: 'center' },
  calDayText:     { color: TEXT },
  calSelectedRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E6F4F1' },
  calSelectedText:{ color: TEAL, fontWeight: '600' },
  calHint:        { color: GRAY2, textAlign: 'center' },

  durationBtn:         { alignItems: 'center', borderWidth: 1.5, borderColor: BORDER, backgroundColor: WHITE },
  durationBtnActive:   { borderColor: TEAL, backgroundColor: '#E6F4F1' },
  durationLabel:       { fontWeight: '600', color: GRAY },
  durationLabelActive: { color: TEAL },


  textarea:      { borderWidth: 1.5, borderColor: BORDER, color: TEXT, backgroundColor: WHITE, minHeight: 90 },

  fieldError:     { flexDirection: 'row', alignItems: 'center' },
  fieldErrorText: { color: RED },

  errorBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF2F2' },
  errorText:   { color: RED },
  retryText:   { color: RED, fontWeight: '700' },

  submitBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: TEAL },
  submitText: { fontWeight: '700', color: WHITE },

  successScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: BG, padding: 32, gap: 16 },
  successTitle:  { fontWeight: '800', color: TEXT },
  successSub:    { color: GRAY, textAlign: 'center', lineHeight: 22 },
  successBtn:    { backgroundColor: TEAL, marginTop: 8 },
  successBtnText:{ fontWeight: '700', color: WHITE },
});

export default PatientMobileAppointment;
