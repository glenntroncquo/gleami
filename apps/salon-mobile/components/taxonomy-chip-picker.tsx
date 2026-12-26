import { Pressable } from '@/components/pressable-scale';
import { AppIcon } from '@/components/app-icon';
import React from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Colors, Design } from '@/constants/theme';
import type { ProductTaxonomyRow } from '@/lib/api/products';

type Props = {
  options: ProductTaxonomyRow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  noneLabel: string;
  theme: typeof Colors.light;
  allowNone?: boolean;
  createLabel?: string;
  createPlaceholder?: string;
  createErrorLabel?: string;
  deleteLabel?: string;
  /** Shows a delete button next to the selected chip. */
  onDelete?: (option: ProductTaxonomyRow) => void;
  /** Must also add the new row to `options`, or there is no chip to show. */
  onCreate?: (name: string) => Promise<ProductTaxonomyRow>;
};

/**
 * Horizontal chip row for picking (or creating) a product category/line —
 * the app has no native select dependency, so this mirrors the existing
 * color-swatch chip pattern in app/services/new.tsx instead of introducing one.
 */
export function TaxonomyChipPicker({
  options,
  selectedId,
  onSelect,
  noneLabel,
  theme,
  allowNone = true,
  createLabel,
  createPlaceholder,
  createErrorLabel,
  onCreate,
  deleteLabel,
  onDelete,
}: Props) {
  const styles = createStyles(theme);
  const [adding, setAdding] = React.useState(false);
  const [draftName, setDraftName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const savingRef = React.useRef(false);
  const scrollRef = React.useRef<ScrollView>(null);
  const chipOffsets = React.useRef(new Map<string, number>());
  const revealId = React.useRef<string | null>(null);

  const scrollToChip = (x: number) => scrollRef.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });

  const handleCreate = async () => {
    const trimmed = draftName.trim();
    if (!trimmed || !onCreate || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const created = await onCreate(trimmed);
      onSelect(created.id);
      // A brand-new chip has no position yet; its onLayout does the scrolling.
      revealId.current = created.id;
      const offset = chipOffsets.current.get(created.id);
      if (offset !== undefined) {
        revealId.current = null;
        scrollToChip(offset);
      }
      setDraftName('');
      setAdding(false);
    } catch {
      setFailed(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <View>
      <ScrollView
        ref={scrollRef}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}>
        {allowNone ? (
          <Pressable
            style={[styles.chip, selectedId === null && styles.chipSelected]}
            onPress={() => onSelect(null)}>
            <Text style={[styles.chipText, selectedId === null && styles.chipTextSelected]}>{noneLabel}</Text>
          </Pressable>
        ) : null}
        {options.map((option) => {
          const isSelected = selectedId === option.id;
          const chip = (
            <Pressable
              key={option.id}
              onLayout={({ nativeEvent }) => {
                chipOffsets.current.set(option.id, nativeEvent.layout.x);
                if (revealId.current !== option.id) return;
                revealId.current = null;
                scrollToChip(nativeEvent.layout.x);
              }}
              style={[styles.chip, isSelected && styles.chipSelected]}
              onPress={() => onSelect(option.id)}>
              <Text style={[styles.chipText, isSelected && styles.chipTextSelected]}>
                {option.name || noneLabel}
              </Text>
            </Pressable>
          );
          if (!isSelected || !onDelete) return chip;
          return [
            chip,
            <Pressable
              key={`${option.id}-delete`}
              accessibilityRole="button"
              accessibilityLabel={deleteLabel}
              style={styles.chip}
              onPress={() => onDelete(option)}>
              <AppIcon name="delete" size={16} color={theme.error} />
            </Pressable>,
          ];
        })}
        {onCreate ? (
          <Pressable style={[styles.chip, styles.addChip]} onPress={() => setAdding(true)}>
            <AppIcon name="add" size={14} color={theme.text} />
            <Text style={styles.chipText}>{createLabel}</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      {adding ? (
        <View style={styles.addRow}>
          <TextInput
            style={styles.addInput}
            placeholder={createPlaceholder}
            placeholderTextColor={theme.muted}
            value={draftName}
            onChangeText={setDraftName}
            autoFocus
            onSubmitEditing={handleCreate}
          />
          <Pressable style={styles.addConfirm} onPress={handleCreate} disabled={saving || !draftName.trim()}>
            <AppIcon name="check" size={18} color={theme.text} />
          </Pressable>
          <Pressable
            style={styles.addConfirm}
            onPress={() => {
              setAdding(false);
              setDraftName('');
              setFailed(false);
            }}>
            <AppIcon name="close" size={18} color={theme.muted} />
          </Pressable>
        </View>
      ) : null}
      {failed && createErrorLabel ? (
        <Text accessibilityRole="alert" style={styles.error}>{createErrorLabel}</Text>
      ) : null}
    </View>
  );
}

const createStyles = (theme: typeof Colors.light) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 2,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: Design.touchTarget,
      paddingHorizontal: 14,
      justifyContent: 'center',
      borderRadius: Design.pillRadius,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.card,
    },
    chipSelected: {
      backgroundColor: theme.blueTint,
      borderColor: `${theme.brandBlue}55`,
    },
    addChip: {
      borderStyle: 'dashed',
    },
    chipText: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.text,
    },
    chipTextSelected: {
      color: theme.tint,
    },
    addRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 8,
    },
    addInput: {
      flex: 1,
      minHeight: Design.touchTarget,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.card,
      borderRadius: 12,
      paddingHorizontal: 12,
      fontSize: 14,
      color: theme.text,
    },
    error: { fontSize: 13, marginTop: 6, color: theme.error },
    addConfirm: {
      width: Design.touchTarget,
      height: Design.touchTarget,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
