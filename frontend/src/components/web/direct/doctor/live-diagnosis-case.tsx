import { useEffect, useRef, useState } from 'react';
import { PatientPicker } from '@/components/web/pickers/patient-picker';
import { Banner, Button, InfoRow, SectionCard, TagListField, TextField } from '@/components/web/ui';
import type { DoctorPatient } from '@/hooks/use-doctor-patients';
import { api } from '@/lib/auth/auth.interceptor';
import { analyseImage, generateImageReport, type Analysis, type GeneratedReport } from './imaging-analysis';

export function LiveDiagnosisCase({ onClose }: { onClose: () => void }) {
  const [patient, setPatient] = useState<DoctorPatient | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [caseId, setCaseId] = useState<number | null>(null);
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [report, setReport] = useState<GeneratedReport | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const busy = !!step;

  async function runAnalysis() {
    if (!patient || !file || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    try {
      let id = caseId;
      if (id === null) {
        setStep('Creating imaging case');
        const clinicalNotes = [symptoms.length ? `Presenting symptoms: ${symptoms.join(', ')}.` : '', notes.trim()].filter(Boolean).join('\n');
        const { data } = await api.post<{ id: number }>('/api/ai/cases', {
          patient_system_id: patient.patient_system_id, clinical_notes: clinicalNotes,
        }, { signal: controller.signal });
        if (!Number.isSafeInteger(data.id) || data.id <= 0) throw new Error('Invalid case ID');
        id = data.id;
        setCaseId(id);
      }
      setStep('Sending image for analysis');
      setAnalysis(await analyseImage(id, file, controller.signal, setStep));
    } catch {
      if (!controller.signal.aborted) setError('Image analysis could not be completed. Check the image and try again.');
    } finally {
      request.current = null;
      setStep('');
    }
  }

  async function generateReport() {
    if (caseId === null || !analysis || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setStep('Generating report');
    try {
      setReport(await generateImageReport(caseId, analysis, controller.signal));
    } catch {
      if (!controller.signal.aborted) setError('The report could not be generated. You can try again.');
    } finally {
      request.current = null;
      setStep('');
    }
  }

  const displayedReport = report ?? analysis?.report;
  const evidence = report ? report.evidence_refs.map(ref => ref.source) : analysis?.report.evidence;
  return (
    <SectionCard title={caseId ? `Imaging case ${caseId}` : 'New imaging case'}>
      {error ? <Banner tone="danger" text={error} /> : null}
      {busy && <Banner tone="info" text={step} />}
      {!analysis ? <>
        <PatientPicker value={patient?.patient_system_id} onChange={(_, selected) => setPatient(selected)} disabled={busy || caseId !== null} required />
        {patient && <>
          <InfoRow label="Patient ID" value={patient.patient_system_id} />
          <InfoRow label="Date of birth" value={patient.date_of_birth} />
        </>}
        <label>Chest X-ray (DICOM, PNG or JPEG)
          <input type="file" accept=".dcm,.png,.jpg,.jpeg" disabled={busy}
            onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); }}
            style={{ display: 'block', maxWidth: '100%', marginTop: 6 }} />
        </label>
        <TagListField label="Presenting symptoms" value={symptoms} onChange={setSymptoms} disabled={busy || caseId !== null} />
        <TextField label="Clinical notes" value={notes} onChange={setNotes} multiline disabled={busy || caseId !== null} />
        <Button label="Run image analysis" disabled={busy || !file || !patient} onPress={runAnalysis} />
      </> : <>
        <InfoRow label="Patient" value={patient?.full_name} />
        <InfoRow label="Uploaded file" value={file?.name} />
        <InfoRow label="Model prediction" value={analysis.prediction.label} />
        <InfoRow label="Model confidence" value={`${Math.round(analysis.prediction.confidence * 100)}%`} />
        {analysis.prediction.top_labels.map(({ label, score }) =>
          <InfoRow key={label} label={label} value={`${Math.round(score * 100)}%`} />)}
        {displayedReport && <>
          <InfoRow label={report ? 'Generated report' : 'Model draft'} value={displayedReport.diagnosis} />
          <InfoRow label="Proposed treatment plan" value={displayedReport.treatment_plan} />
          {displayedReport.warnings.map((warning, i) => <InfoRow key={i} label="Model warning" value={warning.description} />)}
          {report?.drug_regimen.map((regimen, i) => <InfoRow key={i} label={regimen.name} value={[regimen.dose, regimen.frequency, regimen.duration].join(' · ')} />)}
          {evidence?.map((source, i) => <InfoRow key={i} label="Reference" value={source} />)}
        </>}
        {!report && <Button label="Generate report" disabled={busy} onPress={generateReport} />}
      </>}
      <Button label="Close patient case" variant="secondary" onPress={onClose} disabled={busy} />
    </SectionCard>
  );
}
