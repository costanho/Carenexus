import { z } from 'zod';
import { api, BASE_URL } from '@/lib/auth/auth.interceptor';
import { getAccessToken } from '@/lib/auth/auth.storage';

const prediction = z.object({
  label: z.string().min(1),
  confidence: z.number().min(0).max(1),
  top_labels: z.array(z.object({ label: z.string(), score: z.number().min(0).max(1) })).default([]),
});
const report = z.object({
  diagnosis: z.string(),
  treatment_plan: z.string(),
  warnings: z.array(z.object({ description: z.string() })).default([]),
});
const streamedReport = report.extend({ evidence: z.array(z.string()).default([]) });
const generatedReport = report.extend({
  evidence_refs: z.array(z.object({ source: z.string(), key_excerpt: z.string().optional() })).default([]),
  drug_regimen: z.array(z.object({ name: z.string(), dose: z.string(), frequency: z.string(), duration: z.string() })).default([]),
});
const reportResponse = z.object({ case_id: z.number().int(), report: generatedReport });
export type GeneratedReport = z.infer<typeof generatedReport>;
export type Analysis = { prediction: z.infer<typeof prediction>; report: z.infer<typeof streamedReport> };

const STEP_NAMES: Record<string, string> = {
  uploading: 'Receiving image', converting: 'Converting image', preprocessing: 'Preparing image',
  densenet: 'Running image model', gradcam: 'Generating heatmap', embedding: 'Retrieving references',
  llm: 'Preparing draft report', database: 'Saving results',
};

export async function analyseImage(caseId: number, file: File, signal: AbortSignal, onStep: (step: string) => void): Promise<Analysis> {
  const token = await getAccessToken();
  if (!token) throw new Error('Sign in again to analyse an image.');
  const form = new FormData();
  form.append('file', file);
  const response = await fetch(new URL(`/api/ai/cases/${caseId}/analyse`, BASE_URL), {
    method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, body: form, signal,
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('The imaging service could not start analysis.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let model: Analysis['prediction'] | undefined;
  let draft: Analysis['report'] | undefined;

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        const event = JSON.parse(payload);
        if (event.status === 'error') throw new Error('Image analysis stopped before completion.');
        if (event.status === 'active' && STEP_NAMES[event.step]) onStep(STEP_NAMES[event.step]);
        if (event.status !== 'done') continue;
        if (event.step === 'densenet') model = prediction.parse(event);
        if (event.step === 'llm') draft = streamedReport.parse(event);
        if (event.step === 'complete' && model && draft) return { prediction: model, report: draft };
      }
      if (done) throw new Error('The imaging service did not confirm a complete result.');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function generateImageReport(caseId: number, result: Analysis, signal: AbortSignal): Promise<GeneratedReport> {
  const { data } = await api.post(`/api/ai/cases/${caseId}/report`, {
    case_id: caseId, prediction_label: result.prediction.label, prediction_confidence: result.prediction.confidence,
  }, { signal, timeout: 0 });
  const response = reportResponse.parse(data);
  if (response.case_id !== caseId) throw new Error('The report belongs to a different case.');
  return response.report;
}
