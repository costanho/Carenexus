import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface ClinicalListProgressProps {
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  /** A failed refresh or next page keeps the earlier rows on screen. */
  error?: string | null;
  refetch?: () => void;
  countsFromLoaded?: boolean;
}

export function ClinicalListProgress({ hasMore, loadingMore, loadMore, error, refetch, countsFromLoaded = true }: ClinicalListProgressProps) {
  if (!hasMore && !error) return null;
  return (
    <View style={styles.footer}>
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {error && refetch && (
        <TouchableOpacity onPress={refetch} style={styles.button} accessibilityRole="button">
          <Text style={styles.actionText}>Refresh list</Text>
        </TouchableOpacity>
      )}
      {hasMore && (
        <>
          {countsFromLoaded && <Text style={styles.hint}>Counts reflect the results loaded so far.</Text>}
          <TouchableOpacity
            onPress={loadMore}
            disabled={loadingMore}
            accessibilityRole="button"
            accessibilityState={{ disabled: loadingMore, busy: loadingMore }}
            style={styles.button}
          >
            <Text style={styles.actionText}>{loadingMore ? 'Loading more…' : 'Load more'}</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  hint: { color: '#6B7280', fontSize: 13, textAlign: 'center' },
  error: { color: '#B91C1C', fontSize: 13, textAlign: 'center' },
  button: { borderWidth: 1, borderColor: '#0F766E', borderRadius: 8, justifyContent: 'center', minHeight: 44, paddingHorizontal: 20 },
  actionText: { color: '#0F766E', fontWeight: '700' },
});
