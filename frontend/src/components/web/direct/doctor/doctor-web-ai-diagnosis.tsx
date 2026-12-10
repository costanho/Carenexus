import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, colors, Icon, InfoRow, Screen, SectionCard, space } from '@/components/web/ui';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/auth/auth.interceptor';
import type { SectionProps } from '@/lib/nav/sections';
import { LiveDiagnosisCase } from './live-diagnosis-case';

type ExampleStep = 'intro' | 'case' | 'attachment' | 'pipeline' | 'report' | 'reviewed';

function ExampleCase() {
  const [step, setStep] = useState<ExampleStep>('intro');
  const reset = () => setStep('intro');

  if (step === 'intro') {
    return (
      <SectionCard title="Example walkthrough" subtitle="Explore the imaging workflow with a fictional case and a simulated attachment.">
        <Button label="Open example case" icon="folder-open-outline" onPress={() => setStep('case')} />
      </SectionCard>
    );
  }

  return (
    <SectionCard title={step === 'reviewed' ? 'Example review complete' : 'Example case · DEMO-001'}
      subtitle="Synthetic walkthrough · Changes stay in this browser session.">
      {step === 'case' && <>
        <InfoRow label="Patient" value="Example patient" />
        <InfoRow label="Study" value="Chest X-ray" />
        <Button label="Attach example X-ray" icon="attach-outline" onPress={() => setStep('attachment')} />
      </>}
      {step === 'attachment' && <>
        <View style={styles.attachment}>
          <Icon name="document-attach-outline" size={24} color={colors.textMuted} />
          <Text style={styles.body}>example-chest-xray.dcm · Simulated attachment</Text>
        </View>
        <Button label="Preview analysis steps" onPress={() => setStep('pipeline')} />
      </>}
      {step === 'pipeline' && <>
        <InfoRow label="Image preparation" value="Convert the image and prepare it for analysis." />
        <InfoRow label="Model processing" value="Run the image model and generate a heatmap." />
        <InfoRow label="Report preparation" value="Collect model output and references for clinician review." />
        <Button label="View example report" onPress={() => setStep('report')} />
      </>}
      {step === 'report' && <>
        <InfoRow label="Example report" value="DEMO-001 · Chest X-ray" />
        <InfoRow label="Model findings" value="No inference was run for this example." />
        <InfoRow label="Review status" value="Awaiting example review" />
        <Button label="Mark example reviewed" icon="checkmark-outline" onPress={() => setStep('reviewed')} />
      </>}
      {step === 'reviewed' && <>
        <InfoRow label="Report" value="DEMO-001 · Reviewed in walkthrough" />
        <Button label="Restart walkthrough" variant="secondary" onPress={reset} />
      </>}
      {step !== 'reviewed' && <Button label="Close example" variant="ghost" onPress={reset} />}
    </SectionCard>
  );
}

export default function DoctorWebAIDiagnosis({ theme }: SectionProps) {
  const capability = useResource(async () => {
    const { data } = await api.get<{ available: boolean }>('/api/ai/status');
    return data.available === true;
  }, [], { errorMessage: 'Could not check live analysis availability.' });
  const [live, setLive] = useState(false);

  return (
    <Screen title="AI Diagnosis" subtitle="Review chest X-ray cases and image-analysis reports." theme={theme}>
      {capability.error ? (
        <Banner tone="warning" text="Could not check live analysis availability." action={{ label: 'Retry', onPress: capability.refetch }} />
      ) : capability.data === false ? (
        <Banner tone="info" text="Live image analysis is unavailable in this environment." />
      ) : capability.loading ? (
        <Banner tone="info" text="Checking live image analysis availability…" />
      ) : null}
      {capability.data && !capability.error && (live
        ? <LiveDiagnosisCase onClose={() => setLive(false)} />
        : <SectionCard title="Live analysis"><Button label="Start a patient case" onPress={() => setLive(true)} /></SectionCard>)}
      {!live && <ExampleCase />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  attachment: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  body: { color: colors.text, flexShrink: 1 },
});
