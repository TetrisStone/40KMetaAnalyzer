import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Swords,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { parseDiceExpr } from '../engine/dice';
import {
  buildAbilityEffectSummary,
  formatWeaponKeywords,
  parseWeaponKeywordString,
} from '../lib/datasheetOverride';
import {
  AbilityEffect,
  AbilityPhase,
  AbilityScope,
  AbilityTargetCond,
  AbilityTiming,
  DatasheetAbilityOverride,
  DatasheetCostOverride,
  DatasheetFull,
  DatasheetModelOverride,
  DatasheetOverride,
  DatasheetWargearCost,
  DatasheetWeaponOverride,
} from '../types/domain';

interface DatasheetEditorModalProps {
  open: boolean;
  datasheet: DatasheetFull | null;
  isStaticMode?: boolean;
  onClose: () => void;
  onSave: (override: DatasheetOverride) => Promise<void>;
  onReset: (datasheetId: string) => Promise<void>;
}

type EditorTab = 'stats' | 'weapons' | 'abilities' | 'keywords';

interface EditableWeapon extends DatasheetWeaponOverride {
  kwText: string;
}

interface EditableAbility extends DatasheetAbilityOverride {
  customSummary: boolean;
}

const QUICK_WEAPON_KEYWORDS = [
  'Lethal Hits',
  'Sustained Hits 1',
  'Devastating Wounds',
  'Twin-linked',
  'Torrent',
  'Ignores Cover',
  'Lance',
  'Heavy',
  'Assault',
  'Close-Quarters',
  'Blast 1',
  'Cleave 2',
  'Rapid Fire 1',
  'Melta 2',
  'Anti-Vehicle 4+',
  'Anti-Infantry 4+',
  'Precision',
  'Psychic',
  'Hazardous',
  'Indirect Fire',
  'Extra Attacks',
];

function createEmptyEffect(): AbilityEffect {
  return {
    timing: 'always',
    scope: 'unit',
    phase: 'all',
    summary: 'Manueller Effekt',
  };
}

export const DatasheetEditorModal: React.FC<DatasheetEditorModalProps> = ({
  open,
  datasheet,
  isStaticMode = false,
  onClose,
  onSave,
  onReset,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const baseId = useId();

  const [tab, setTab] = useState<EditorTab>('stats');
  const [models, setModels] = useState<DatasheetModelOverride[]>([]);
  const [costs, setCosts] = useState<DatasheetCostOverride[]>([]);
  const [wargearCosts, setWargearCosts] = useState<DatasheetWargearCost[]>([]);
  const [weapons, setWeapons] = useState<EditableWeapon[]>([]);
  const [abilities, setAbilities] = useState<EditableAbility[]>([]);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [newKeyword, setNewKeyword] = useState('');
  const [note, setNote] = useState('');

  const [expandedAbilityIdx, setExpandedAbilityIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Hydrate form state whenever modal opens for a datasheet
  useEffect(() => {
    if (!open || !datasheet) return;
    setTab('stats');
    setErrorMsg(null);
    setConfirmReset(false);
    setExpandedAbilityIdx(null);

    setModels(
      datasheet.models.length > 0
        ? datasheet.models.map((m) => ({
            line: m.line,
            model: m.model,
            m: m.m,
            t: m.t,
            sv: m.sv,
            inv: m.inv,
            inv_ranged: m.inv_ranged !== undefined ? m.inv_ranged : m.inv,
            inv_melee: m.inv_melee !== undefined ? m.inv_melee : m.inv,
            inv_conditional: Boolean(m.inv_conditional),
            w: m.w,
            ld: m.ld,
            oc: m.oc,
            base_size: m.base_size || '',
          }))
        : [
            {
              line: '1',
              model: datasheet.name,
              m: 6,
              t: 4,
              sv: 3,
              inv: null,
              inv_ranged: null,
              inv_melee: null,
              inv_conditional: false,
              w: 2,
              ld: 6,
              oc: 1,
              base_size: '',
            },
          ]
    );

    setCosts(
      datasheet.costs.length > 0
        ? datasheet.costs.map((c) => ({
            models: c.models,
            pts: c.pts,
            description: c.description,
          }))
        : [{ models: 1, pts: 100, description: '1 model' }]
    );

    setWargearCosts((datasheet.wargearCosts ?? []).map((wc) => ({ ...wc })));

    setWeapons(
      datasheet.weapons.map((w) => ({
        line: w.line,
        line_in_wargear: w.line_in_wargear,
        name: w.name,
        melee: w.melee,
        range_in: w.range_in,
        bs_ws: w.bs_ws,
        s: w.s,
        ap: w.ap,
        a_raw: w.a_raw || String(w.a_mean),
        d_raw: w.d_raw || String(w.d_mean),
        keywords: w.keywords.map((k) => ({ ...k })),
        kwText: formatWeaponKeywords(w.keywords),
      }))
    );

    setAbilities(
      datasheet.abilities.map((a) => ({
        line: a.line,
        model: a.model,
        name: a.name,
        type: a.type || 'Datasheet',
        parameter: a.parameter || '',
        effect: a.effect ? { ...a.effect } : null,
        customSummary: false,
      }))
    );

    setKeywords([...datasheet.keywords]);
    setNewKeyword('');
    setNote(datasheet.manualOverride?.note ?? '');
  }, [open, datasheet]);

  // Synchronize native <dialog> top-layer modal open/close state
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && datasheet) {
      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, datasheet]);

  // Validate dice expressions on weapons
  const invalidWeaponRows = useMemo(() => {
    const map = new Map<number, { aBad: boolean; dBad: boolean }>();
    weapons.forEach((w, idx) => {
      const aBad = !parseDiceExpr(w.a_raw).valid;
      const dBad = !parseDiceExpr(w.d_raw).valid;
      if (aBad || dBad) map.set(idx, { aBad, dBad });
    });
    return map;
  }, [weapons]);

  const updateModel = (idx: number, patch: Partial<DatasheetModelOverride>) => {
    setModels((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  };

  const updateCost = (idx: number, patch: Partial<DatasheetCostOverride>) => {
    setCosts((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const updateWeapon = (idx: number, patch: Partial<EditableWeapon>) => {
    setWeapons((prev) => prev.map((w, i) => (i === idx ? { ...w, ...patch } : w)));
  };

  const appendWeaponKeyword = (idx: number, kw: string) => {
    setWeapons((prev) =>
      prev.map((w, i) => {
        if (i !== idx) return w;
        const existing = w.kwText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        if (existing.some((t) => t.toLowerCase() === kw.toLowerCase())) return w;
        const nextText = existing.length > 0 ? `${existing.join(', ')}, ${kw}` : kw;
        return { ...w, kwText: nextText };
      })
    );
  };

  const updateAbility = (idx: number, patch: Partial<EditableAbility>) => {
    setAbilities((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  const updateAbilityEffect = (idx: number, patch: Partial<AbilityEffect>) => {
    setAbilities((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const cur = a.effect ?? createEmptyEffect();
        const next: AbilityEffect = { ...cur, ...patch };
        if (!a.customSummary && patch.summary === undefined) {
          next.summary = buildAbilityEffectSummary(next);
        }
        return { ...a, effect: next };
      })
    );
  };

  const handleAddKeyword = () => {
    const clean = newKeyword.trim();
    if (!clean) return;
    if (!keywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
      setKeywords((prev) => [...prev, clean]);
    }
    setNewKeyword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!datasheet) return;
    setErrorMsg(null);

    if (models.length === 0) {
      setTab('stats');
      setErrorMsg('Mindestens ein Modellprofil ist erforderlich.');
      return;
    }
    if (costs.length === 0 || costs.some((c) => c.models < 1 || c.pts < 1)) {
      setTab('stats');
      setErrorMsg('Bitte gültige Truppgrößen (≥ 1 Modell) und Punktkosten (≥ 1 Pkt) angeben.');
      return;
    }
    if (invalidWeaponRows.size > 0) {
      setTab('weapons');
      setErrorMsg('Mindestens eine Waffe hat einen ungültigen Würfelausdruck bei A oder D (z. B. 4, D6, D6+3, 2D3).');
      return;
    }

    const override: DatasheetOverride = {
      datasheet_id: datasheet.id,
      models,
      costs: [...costs]
        .sort((a, b) => a.models - b.models)
        .map((c) => ({
          models: Math.max(1, Math.round(c.models)),
          pts: Math.max(1, Math.round(c.pts)),
          description: `${Math.max(1, Math.round(c.models))} ${
            Math.max(1, Math.round(c.models)) === 1 ? 'model' : 'models'
          }`,
        })),
      wargearCosts: wargearCosts
        .map((wc) => ({ name: wc.name.trim(), pts: Math.max(0, Math.round(wc.pts)) }))
        .filter((wc) => wc.name.length > 0 && wc.pts > 0),
      weapons: weapons
        .filter((w) => w.name.trim().length > 0)
        .map((w) => ({
          line: w.line,
          line_in_wargear: w.line_in_wargear,
          name: w.name.trim(),
          melee: w.melee,
          range_in: w.melee ? 0 : Math.max(0, Math.round(w.range_in)),
          bs_ws: w.bs_ws,
          s: Math.max(1, Math.round(w.s)),
          ap: Math.max(0, Math.min(6, Math.round(w.ap))),
          a_raw: w.a_raw.trim() || '1',
          d_raw: w.d_raw.trim() || '1',
          keywords: parseWeaponKeywordString(w.kwText),
        })),
      abilities: abilities
        .filter((a) => a.name.trim().length > 0)
        .map((a) => ({
          line: a.line,
          model: a.model ?? '',
          name: a.name.trim(),
          type: a.type.trim() || 'Datasheet',
          parameter: a.parameter?.trim() ?? '',
          effect: a.effect
            ? {
                ...a.effect,
                summary: a.effect.summary.trim() || buildAbilityEffectSummary(a.effect),
              }
            : null,
        })),
      keywords,
      note: note.trim() || undefined,
      updated_at: new Date().toISOString(),
    };

    setSaving(true);
    try {
      await onSave(override);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    if (!datasheet) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onReset(datasheet.id);
      setConfirmReset(false);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Zurücksetzen fehlgeschlagen.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (open) onClose();
      }}
      className="datasheet-editor-dialog fixed inset-0 m-auto w-[min(96vw,960px)] max-h-[90vh] p-0 bg-[#0D1422] text-[#E6EDF5] border border-[#24344D] rounded-xl shadow-2xl flex-col overflow-hidden"
    >
      {datasheet && (
        <form onSubmit={handleSubmit} className="flex flex-col max-h-[90vh] w-full overflow-hidden">
          {/* Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2B3E] bg-[#0A101C] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Pencil className="w-4 h-4 text-amber-400 shrink-0" />
                <h1 id={titleId} className="text-sm sm:text-base font-bold text-[#E6EDF5] truncate">
                  Einheit bearbeiten: {datasheet.name}
                </h1>
                {datasheet.hasManualOverride && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 font-medium">
                    Manuell überschrieben
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#8C9DB5] mt-0.5">
                {datasheet.faction_name} · ID {datasheet.id} ·{' '}
                {isStaticMode
                  ? 'Speichert lokal im Browser (Offline-PWA)'
                  : 'Speichert dauerhaft in SQLite (überlebt Wahapedia-Updates)'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Dialog schließen"
              className="p-1.5 rounded-lg bg-[#101826] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Section Tabs */}
          <div
            role="tablist"
            aria-label="Bereiche des Einheiten-Editors"
            className="px-4 sm:px-5 pt-2.5 pb-2 border-b border-[#1E2B3E] bg-[#0B111B] flex flex-wrap gap-1.5 shrink-0"
          >
            {(
              [
                ['stats', 'Stats & Punkte', Shield, `${models.length} / ${costs.length}`],
                ['weapons', 'Waffen', Swords, `${weapons.length}`],
                ['abilities', 'Abilities', Sparkles, `${abilities.length}`],
                ['keywords', 'Keywords', Tag, `${keywords.length}`],
              ] as Array<[EditorTab, string, React.ComponentType<{ className?: string }>, string]>
            ).map(([key, label, Icon, badge]) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                      : 'bg-[#101826] border-[#1F2A3C] text-[#94A3B8] hover:text-[#E6EDF5]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[#0A0F1A] text-[#8C9DB5]">
                    {badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
            {errorMsg && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200"
              >
                {errorMsg}
              </div>
            )}

            {/* TAB 1: STATS & POINTS */}
            {tab === 'stats' && (
              <div className="space-y-5">
                <fieldset className="space-y-3 border border-[#1E2B3E] rounded-lg p-3.5 bg-[#0A0F1A]">
                  <div className="flex items-center justify-between gap-2">
                    <legend className="text-xs font-semibold text-[#E6EDF5] px-1">
                      Modell-Profile (M / T / Sv / Inv / W / Ld / OC)
                    </legend>
                    <button
                      type="button"
                      onClick={() =>
                        setModels((prev) => [
                          ...prev,
                          {
                            line: String(prev.length + 1),
                            model: `${datasheet.name} (Profil ${prev.length + 1})`,
                            m: prev[0]?.m ?? 6,
                            t: prev[0]?.t ?? 4,
                            sv: prev[0]?.sv ?? 3,
                            inv: prev[0]?.inv ?? null,
                            inv_ranged: prev[0]?.inv_ranged ?? null,
                            inv_melee: prev[0]?.inv_melee ?? null,
                            inv_conditional: false,
                            w: prev[0]?.w ?? 2,
                            ld: prev[0]?.ld ?? 6,
                            oc: prev[0]?.oc ?? 1,
                            base_size: prev[0]?.base_size ?? '',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-[#101826] border border-[#253347] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Modellprofil
                    </button>
                  </div>

                  {models.map((m, idx) => {
                    const phaseDiff = m.inv_ranged !== m.inv_melee;
                    return (
                      <div
                        key={`${m.line}-${idx}`}
                        className="p-3 rounded-lg bg-[#101826] border border-[#1F2A3C] space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex-1 min-w-[200px]">
                            <label
                              htmlFor={`${baseId}-m-name-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              Modellname
                            </label>
                            <input
                              id={`${baseId}-m-name-${idx}`}
                              type="text"
                              value={m.model}
                              onChange={(e) => updateModel(idx, { model: e.target.value })}
                              required
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2.5 py-1.5 text-xs text-[#E6EDF5]"
                            />
                          </div>
                          {models.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setModels((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label={`Modellprofil ${m.model} entfernen`}
                              className="mt-4 p-1.5 text-[#6E8099] hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                          <div>
                            <label
                              htmlFor={`${baseId}-m-m-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              M (Zoll)
                            </label>
                            <input
                              id={`${baseId}-m-m-${idx}`}
                              type="number"
                              min={0}
                              max={60}
                              value={m.m}
                              onChange={(e) => updateModel(idx, { m: Number(e.target.value) })}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-t-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              T
                            </label>
                            <input
                              id={`${baseId}-m-t-${idx}`}
                              type="number"
                              min={1}
                              max={20}
                              value={m.t}
                              onChange={(e) => updateModel(idx, { t: Number(e.target.value) })}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-sv-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              Sv (+)
                            </label>
                            <input
                              id={`${baseId}-m-sv-${idx}`}
                              type="number"
                              min={2}
                              max={7}
                              value={m.sv}
                              onChange={(e) => updateModel(idx, { sv: Number(e.target.value) })}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-w-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              W (LP)
                            </label>
                            <input
                              id={`${baseId}-m-w-${idx}`}
                              type="number"
                              min={1}
                              max={100}
                              value={m.w}
                              onChange={(e) => updateModel(idx, { w: Number(e.target.value) })}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-ld-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              Ld (+)
                            </label>
                            <input
                              id={`${baseId}-m-ld-${idx}`}
                              type="number"
                              min={2}
                              max={12}
                              value={m.ld}
                              onChange={(e) => updateModel(idx, { ld: Number(e.target.value) })}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-oc-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              OC
                            </label>
                            <input
                              id={`${baseId}-m-oc-${idx}`}
                              type="number"
                              min={0}
                              max={30}
                              value={m.oc}
                              onChange={(e) => updateModel(idx, { oc: Number(e.target.value) })}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                        </div>

                        {/* Invulnerable Save controls (unified or phase-split) */}
                        <div className="pt-2 border-t border-[#1A2434] grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                          <div>
                            <label
                              htmlFor={`${baseId}-m-inv-${idx}`}
                              className="block text-[11px] text-amber-300 mb-1"
                            >
                              Invul allgemein (2–6, leer = kein)
                            </label>
                            <input
                              id={`${baseId}-m-inv-${idx}`}
                              type="number"
                              min={2}
                              max={6}
                              placeholder="Keiner"
                              value={m.inv ?? ''}
                              onChange={(e) => {
                                const v = e.target.value === '' ? null : Number(e.target.value);
                                updateModel(idx, {
                                  inv: v,
                                  inv_ranged: v,
                                  inv_melee: v,
                                });
                              }}
                              className="w-full bg-[#0A0F1A] border border-amber-500/40 rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-invr-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              Invul Fernkampf {phaseDiff ? '(abweichend)' : ''}
                            </label>
                            <input
                              id={`${baseId}-m-invr-${idx}`}
                              type="number"
                              min={2}
                              max={6}
                              placeholder="Keiner"
                              value={m.inv_ranged ?? ''}
                              onChange={(e) => {
                                const v = e.target.value === '' ? null : Number(e.target.value);
                                updateModel(idx, {
                                  inv_ranged: v,
                                  inv: v ?? m.inv_melee,
                                });
                              }}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`${baseId}-m-invm-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              Invul Nahkampf {phaseDiff ? '(abweichend)' : ''}
                            </label>
                            <input
                              id={`${baseId}-m-invm-${idx}`}
                              type="number"
                              min={2}
                              max={6}
                              placeholder="Keiner"
                              value={m.inv_melee ?? ''}
                              onChange={(e) => {
                                const v = e.target.value === '' ? null : Number(e.target.value);
                                updateModel(idx, {
                                  inv_melee: v,
                                  inv: m.inv_ranged ?? v,
                                });
                              }}
                              className="w-full bg-[#0A0F1A] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div className="flex items-center gap-2 pb-1.5">
                            <input
                              id={`${baseId}-m-invc-${idx}`}
                              type="checkbox"
                              checked={m.inv_conditional}
                              onChange={(e) =>
                                updateModel(idx, { inv_conditional: e.target.checked })
                              }
                              className="accent-amber-500 w-4 h-4 cursor-pointer"
                            />
                            <label
                              htmlFor={`${baseId}-m-invc-${idx}`}
                              className="text-xs text-[#CBD5E1] cursor-pointer"
                            >
                              Bedingter Invul (z. B. 2++*)
                            </label>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </fieldset>

                {/* Unit Sizes & Points */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <fieldset className="space-y-2.5 border border-[#1E2B3E] rounded-lg p-3.5 bg-[#0A0F1A]">
                    <div className="flex items-center justify-between gap-2">
                      <legend className="text-xs font-semibold text-[#E6EDF5] px-1">
                        Punktkosten &amp; Truppgrößen
                      </legend>
                      <button
                        type="button"
                        onClick={() =>
                          setCosts((prev) => [
                            ...prev,
                            {
                              models: (prev[prev.length - 1]?.models ?? 5) * 2,
                              pts: (prev[prev.length - 1]?.pts ?? 100) * 2,
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-[#101826] border border-[#253347] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Truppgröße
                      </button>
                    </div>
                    <div className="space-y-2">
                      {costs.map((c, idx) => (
                        <div key={idx} className="flex items-end gap-2">
                          <div className="flex-1">
                            <label
                              htmlFor={`${baseId}-c-mod-${idx}`}
                              className="block text-[11px] text-[#8C9DB5] mb-1"
                            >
                              Modelle
                            </label>
                            <input
                              id={`${baseId}-c-mod-${idx}`}
                              type="number"
                              min={1}
                              max={50}
                              value={c.models}
                              onChange={(e) => updateCost(idx, { models: Number(e.target.value) })}
                              className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          <div className="flex-1">
                            <label
                              htmlFor={`${baseId}-c-pts-${idx}`}
                              className="block text-[11px] text-amber-300 mb-1"
                            >
                              Punkte
                            </label>
                            <input
                              id={`${baseId}-c-pts-${idx}`}
                              type="number"
                              min={1}
                              max={5000}
                              value={c.pts}
                              onChange={(e) => updateCost(idx, { pts: Number(e.target.value) })}
                              className="w-full bg-[#101826] border border-amber-500/40 rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                            />
                          </div>
                          {costs.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setCosts((prev) => prev.filter((_, i) => i !== idx))}
                              aria-label="Truppgröße entfernen"
                              className="p-2 text-[#6E8099] hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </fieldset>

                  {/* Wargear Upgrade Costs */}
                  <fieldset className="space-y-2.5 border border-[#1E2B3E] rounded-lg p-3.5 bg-[#0A0F1A]">
                    <div className="flex items-center justify-between gap-2">
                      <legend className="text-xs font-semibold text-[#E6EDF5] px-1">
                        Ausrüstungskosten (11. Ed. Upgrades)
                      </legend>
                      <button
                        type="button"
                        onClick={() =>
                          setWargearCosts((prev) => [...prev, { name: '', pts: 5 }])
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-[#101826] border border-[#253347] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Upgrade
                      </button>
                    </div>
                    {wargearCosts.length === 0 ? (
                      <div className="text-xs text-[#6E8099] py-2">
                        Keine bepreisten Ausrüstungs-Upgrades hinterlegt.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {wargearCosts.map((wc, idx) => (
                          <div key={idx} className="flex items-end gap-2">
                            <div className="flex-1">
                              <label
                                htmlFor={`${baseId}-wg-name-${idx}`}
                                className="block text-[11px] text-[#8C9DB5] mb-1"
                              >
                                Ausrüstung / Waffe
                              </label>
                              <input
                                id={`${baseId}-wg-name-${idx}`}
                                type="text"
                                placeholder="z. B. Storm Shield"
                                value={wc.name}
                                onChange={(e) =>
                                  setWargearCosts((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, name: e.target.value } : x
                                    )
                                  )
                                }
                                className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs text-[#E6EDF5]"
                              />
                            </div>
                            <div className="w-24">
                              <label
                                htmlFor={`${baseId}-wg-pts-${idx}`}
                                className="block text-[11px] text-[#8C9DB5] mb-1"
                              >
                                +Pkt
                              </label>
                              <input
                                id={`${baseId}-wg-pts-${idx}`}
                                type="number"
                                min={0}
                                max={500}
                                value={wc.pts}
                                onChange={(e) =>
                                  setWargearCosts((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, pts: Number(e.target.value) } : x
                                    )
                                  )
                                }
                                className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setWargearCosts((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label="Upgrade entfernen"
                              className="p-2 text-[#6E8099] hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </fieldset>
                </div>

                {/* Note */}
                <div>
                  <label htmlFor={`${baseId}-note`} className="block text-xs text-[#8C9DB5] mb-1">
                    Notiz / Begründung (optional)
                  </label>
                  <input
                    id={`${baseId}-note`}
                    type="text"
                    maxLength={300}
                    placeholder="z. B. Dez-2026 Errata: Invul 4++ statt 3++ (Wahapedia-CSV noch alt)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-3 py-2 text-xs text-[#E6EDF5]"
                  />
                </div>
              </div>
            )}

            {/* TAB 2: WEAPONS */}
            {tab === 'weapons' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#8C9DB5]">
                    Bearbeite Waffenwerte direkt. Bei <span className="font-mono text-[#CBD5E1]">A</span> und{' '}
                    <span className="font-mono text-[#CBD5E1]">D</span> funktionieren Würfelausdrücke wie{' '}
                    <span className="font-mono text-amber-300">D6+3</span>,{' '}
                    <span className="font-mono text-amber-300">2D3</span> oder{' '}
                    <span className="font-mono text-amber-300">8</span>. Leeres BS/WS = Auto-Hit (Torrent).
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setWeapons((prev) => [
                        ...prev,
                        {
                          line: `m${Date.now().toString(36)}`,
                          line_in_wargear: '1',
                          name: 'Neue Waffe',
                          melee: false,
                          range_in: 24,
                          bs_ws: 3,
                          s: 4,
                          ap: 1,
                          a_raw: '2',
                          d_raw: '1',
                          keywords: [],
                          kwText: '',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-500/15 border border-amber-500/45 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Neue Waffe
                  </button>
                </div>

                {weapons.map((w, idx) => {
                  const bad = invalidWeaponRows.get(idx);
                  return (
                    <div
                      key={`${w.line}:${w.line_in_wargear}:${idx}`}
                      className="p-3.5 rounded-lg bg-[#0A0F1A] border border-[#1E2B3E] space-y-3"
                    >
                      <div className="flex flex-wrap items-end gap-2.5">
                        <div className="flex-1 min-w-[200px]">
                          <label
                            htmlFor={`${baseId}-w-name-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            Waffenname
                          </label>
                          <input
                            id={`${baseId}-w-name-${idx}`}
                            type="text"
                            value={w.name}
                            onChange={(e) => updateWeapon(idx, { name: e.target.value })}
                            required
                            className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs text-[#E6EDF5]"
                          />
                        </div>
                        <div className="w-32">
                          <label
                            htmlFor={`${baseId}-w-type-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            Typ
                          </label>
                          <select
                            id={`${baseId}-w-type-${idx}`}
                            value={w.melee ? 'melee' : 'ranged'}
                            onChange={(e) => {
                              const isMelee = e.target.value === 'melee';
                              updateWeapon(idx, {
                                melee: isMelee,
                                range_in: isMelee ? 0 : w.range_in || 24,
                              });
                            }}
                            className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5]"
                          >
                            <option value="ranged">Fernkampf</option>
                            <option value="melee">Nahkampf</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() => setWeapons((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Waffe ${w.name} entfernen`}
                          className="p-2 text-[#6E8099] hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        <div>
                          <label
                            htmlFor={`${baseId}-w-rng-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            Reichw. (")
                          </label>
                          <input
                            id={`${baseId}-w-rng-${idx}`}
                            type="number"
                            min={0}
                            max={200}
                            disabled={w.melee}
                            value={w.melee ? 0 : w.range_in}
                            onChange={(e) =>
                              updateWeapon(idx, { range_in: Number(e.target.value) })
                            }
                            className="w-full bg-[#101826] border border-[#253347] disabled:opacity-45 rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${baseId}-w-a-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            Attacken (A)
                          </label>
                          <input
                            id={`${baseId}-w-a-${idx}`}
                            type="text"
                            value={w.a_raw}
                            aria-invalid={bad?.aBad ? 'true' : undefined}
                            onChange={(e) => updateWeapon(idx, { a_raw: e.target.value })}
                            className={`w-full bg-[#101826] border rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5] ${
                              bad?.aBad ? 'border-red-500' : 'border-[#253347]'
                            }`}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${baseId}-w-sk-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            {w.melee ? 'WS (+)' : 'BS (+)'}
                          </label>
                          <input
                            id={`${baseId}-w-sk-${idx}`}
                            type="number"
                            min={2}
                            max={6}
                            placeholder="N/A"
                            value={w.bs_ws ?? ''}
                            onChange={(e) =>
                              updateWeapon(idx, {
                                bs_ws: e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${baseId}-w-s-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            Stärke (S)
                          </label>
                          <input
                            id={`${baseId}-w-s-${idx}`}
                            type="number"
                            min={1}
                            max={30}
                            value={w.s}
                            onChange={(e) => updateWeapon(idx, { s: Number(e.target.value) })}
                            className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${baseId}-w-ap-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            AP (−)
                          </label>
                          <input
                            id={`${baseId}-w-ap-${idx}`}
                            type="number"
                            min={0}
                            max={6}
                            value={w.ap}
                            onChange={(e) => updateWeapon(idx, { ap: Number(e.target.value) })}
                            className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${baseId}-w-d-${idx}`}
                            className="block text-[11px] text-[#8C9DB5] mb-1"
                          >
                            Schaden (D)
                          </label>
                          <input
                            id={`${baseId}-w-d-${idx}`}
                            type="text"
                            value={w.d_raw}
                            aria-invalid={bad?.dBad ? 'true' : undefined}
                            onChange={(e) => updateWeapon(idx, { d_raw: e.target.value })}
                            className={`w-full bg-[#101826] border rounded px-2 py-1.5 text-xs font-mono text-[#E6EDF5] ${
                              bad?.dBad ? 'border-red-500' : 'border-[#253347]'
                            }`}
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`${baseId}-w-kw-${idx}`}
                          className="block text-[11px] text-[#8C9DB5]"
                        >
                          Waffen-Keywords (kommagetrennt, z. B. Lethal Hits, Sustained Hits 1, Anti-Vehicle 4+)
                        </label>
                        <input
                          id={`${baseId}-w-kw-${idx}`}
                          type="text"
                          value={w.kwText}
                          onChange={(e) => updateWeapon(idx, { kwText: e.target.value })}
                          placeholder="Keine Keywords"
                          className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                        />
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {QUICK_WEAPON_KEYWORDS.slice(0, 12).map((kw) => (
                            <button
                              key={kw}
                              type="button"
                              onClick={() => appendWeaponKeyword(idx, kw)}
                              className="px-1.5 py-0.5 text-[10px] rounded bg-[#101826] border border-[#1F2A3C] text-[#8C9DB5] hover:text-amber-200 hover:border-amber-500/40 cursor-pointer"
                            >
                              + {kw}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* TAB 3: ABILITIES */}
            {tab === 'abilities' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#8C9DB5]">
                    Hier siehst du <strong className="text-[#E6EDF5]">alle</strong> Abilities (inkl. Utility/Core/Primarch).
                    Aktiviere „Mathhammer-Effekt“, um eine Ability rechnerisch nutzbar zu machen, oder dupliziere Multi-Effekt-Abilities (z. B. <em>The Emperor&apos;s Shield</em> in Passiv + 1×/Spiel).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const nextIdx = abilities.length;
                      setAbilities((prev) => [
                        ...prev,
                        {
                          line: `m${Date.now().toString(36)}`,
                          model: '',
                          name: 'Neue Ability',
                          type: 'Datasheet',
                          parameter: '',
                          effect: createEmptyEffect(),
                          customSummary: false,
                        },
                      ]);
                      setExpandedAbilityIdx(nextIdx);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-500/15 border border-amber-500/45 text-amber-200 hover:bg-amber-500/25 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Neue Ability
                  </button>
                </div>

                <div className="space-y-2.5">
                  {abilities.map((ab, idx) => {
                    const isOpen = expandedAbilityIdx === idx;
                    const eff = ab.effect;
                    return (
                      <div
                        key={`${ab.line}-${idx}`}
                        className={`rounded-lg border transition-colors ${
                          eff
                            ? 'bg-[#0A0F1A] border-amber-500/35'
                            : 'bg-[#0A0F1A] border-[#1E2B3E]'
                        }`}
                      >
                        <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[#E6EDF5]">
                                {ab.name || 'Unbenannte Ability'}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#101826] border border-[#253347] text-[#8C9DB5]">
                                {ab.type || 'Datasheet'}
                                {ab.parameter ? ` · ${ab.parameter}` : ''}
                              </span>
                              {eff ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-200 font-mono">
                                  {eff.timing === 'always'
                                    ? 'Immer aktiv'
                                    : eff.timing === 'once_per_battle'
                                    ? '1×/Spiel'
                                    : 'Situativ'}{' '}
                                  · {eff.summary}
                                </span>
                              ) : (
                                <span className="text-[10px] text-[#6E8099]">Nur Utility / Info</span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setExpandedAbilityIdx(isOpen ? null : idx)}
                              aria-expanded={isOpen}
                              className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#101826] border border-[#253347] text-[#CBD5E1] hover:border-amber-500/50 cursor-pointer"
                            >
                              {isOpen ? 'Zuklappen' : 'Bearbeiten'}
                            </button>
                            <button
                              type="button"
                              title="Ability duplizieren (z. B. zum Aufteilen von Passiv & 1×/Spiel)"
                              onClick={() => {
                                const copy: EditableAbility = {
                                  ...ab,
                                  line: `m${Date.now().toString(36)}_${idx}`,
                                  name: `${ab.name} (Teil 2)`,
                                  effect: ab.effect ? { ...ab.effect } : null,
                                };
                                setAbilities((prev) => [
                                  ...prev.slice(0, idx + 1),
                                  copy,
                                  ...prev.slice(idx + 1),
                                ]);
                                setExpandedAbilityIdx(idx + 1);
                              }}
                              className="p-1.5 rounded bg-[#101826] border border-[#253347] text-[#8C9DB5] hover:text-amber-300 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Ability ${ab.name} löschen`}
                              onClick={() => {
                                setAbilities((prev) => prev.filter((_, i) => i !== idx));
                                if (expandedAbilityIdx === idx) setExpandedAbilityIdx(null);
                              }}
                              className="p-1.5 text-[#6E8099] hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="px-3 pb-3.5 pt-2.5 border-t border-[#1A2434] space-y-3 bg-[#0D1422]/60">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label
                                  htmlFor={`${baseId}-ab-name-${idx}`}
                                  className="block text-[11px] text-[#8C9DB5] mb-1"
                                >
                                  Name
                                </label>
                                <input
                                  id={`${baseId}-ab-name-${idx}`}
                                  type="text"
                                  value={ab.name}
                                  onChange={(e) => updateAbility(idx, { name: e.target.value })}
                                  className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs text-[#E6EDF5]"
                                />
                              </div>
                              <div>
                                <label
                                  htmlFor={`${baseId}-ab-type-${idx}`}
                                  className="block text-[11px] text-[#8C9DB5] mb-1"
                                >
                                  Typ
                                </label>
                                <select
                                  id={`${baseId}-ab-type-${idx}`}
                                  value={
                                    ['Datasheet', 'Core', 'Faction', 'Primarch', 'Wargear'].includes(
                                      ab.type
                                    )
                                      ? ab.type
                                      : 'Datasheet'
                                  }
                                  onChange={(e) => updateAbility(idx, { type: e.target.value })}
                                  className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs text-[#E6EDF5]"
                                >
                                  <option value="Datasheet">Datasheet</option>
                                  <option value="Core">Core</option>
                                  <option value="Faction">Faction</option>
                                  <option value="Primarch">Primarch</option>
                                  <option value="Wargear">Wargear</option>
                                </select>
                              </div>
                              <div>
                                <label
                                  htmlFor={`${baseId}-ab-param-${idx}`}
                                  className="block text-[11px] text-[#8C9DB5] mb-1"
                                >
                                  Parameter (optional, z. B. 5+, 6&quot;)
                                </label>
                                <input
                                  id={`${baseId}-ab-param-${idx}`}
                                  type="text"
                                  value={ab.parameter ?? ''}
                                  onChange={(e) => updateAbility(idx, { parameter: e.target.value })}
                                  className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6EDF5]"
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-2 pt-1">
                              <input
                                id={`${baseId}-ab-haseff-${idx}`}
                                type="checkbox"
                                checked={Boolean(eff)}
                                onChange={(e) =>
                                  updateAbility(idx, {
                                    effect: e.target.checked ? createEmptyEffect() : null,
                                    customSummary: false,
                                  })
                                }
                                className="accent-amber-500 w-4 h-4 cursor-pointer"
                              />
                              <label
                                htmlFor={`${baseId}-ab-haseff-${idx}`}
                                className="text-xs font-medium text-amber-200 cursor-pointer"
                              >
                                Hat strukturierten Mathhammer-Kampfeffekt (schaltbare Karte)
                              </label>
                            </div>

                            {eff && (
                              <div className="space-y-3 pt-2 border-t border-[#1E2B3E]">
                                {/* Meta: Timing, Scope, Phase, TargetCond */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                  <div>
                                    <label
                                      htmlFor={`${baseId}-ab-timing-${idx}`}
                                      className="block text-[11px] text-[#8C9DB5] mb-1"
                                    >
                                      Timing
                                    </label>
                                    <select
                                      id={`${baseId}-ab-timing-${idx}`}
                                      value={eff.timing}
                                      onChange={(e) =>
                                        updateAbilityEffect(idx, {
                                          timing: e.target.value as AbilityTiming,
                                        })
                                      }
                                      className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5]"
                                    >
                                      <option value="always">Immer aktiv (Passiv)</option>
                                      <option value="conditional">Situativ</option>
                                      <option value="once_per_battle">1× pro Spiel</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`${baseId}-ab-scope-${idx}`}
                                      className="block text-[11px] text-[#8C9DB5] mb-1"
                                    >
                                      Wirkungsbereich
                                    </label>
                                    <select
                                      id={`${baseId}-ab-scope-${idx}`}
                                      value={eff.scope}
                                      onChange={(e) =>
                                        updateAbilityEffect(idx, {
                                          scope: e.target.value as AbilityScope,
                                        })
                                      }
                                      className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5]"
                                    >
                                      <option value="unit">Trupp</option>
                                      <option value="model">Nur Modell</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`${baseId}-ab-phase-${idx}`}
                                      className="block text-[11px] text-[#8C9DB5] mb-1"
                                    >
                                      Phase
                                    </label>
                                    <select
                                      id={`${baseId}-ab-phase-${idx}`}
                                      value={eff.phase}
                                      onChange={(e) =>
                                        updateAbilityEffect(idx, {
                                          phase: e.target.value as AbilityPhase,
                                        })
                                      }
                                      className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5]"
                                    >
                                      <option value="all">Alle Phasen</option>
                                      <option value="ranged">Nur Fernkampf</option>
                                      <option value="melee">Nur Nahkampf</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`${baseId}-ab-cond-${idx}`}
                                      className="block text-[11px] text-[#8C9DB5] mb-1"
                                    >
                                      Bedingung
                                    </label>
                                    <select
                                      id={`${baseId}-ab-cond-${idx}`}
                                      value={eff.targetCond ?? 'any'}
                                      onChange={(e) =>
                                        updateAbilityEffect(idx, {
                                          targetCond:
                                            e.target.value === 'any'
                                              ? undefined
                                              : (e.target.value as AbilityTargetCond),
                                        })
                                      }
                                      className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1.5 text-xs text-[#E6EDF5]"
                                    >
                                      <option value="any">Beliebig</option>
                                      <option value="s_gt_t">Eingehend S &gt; T</option>
                                      <option value="monster_vehicle">Gegen Monster/Vehicle</option>
                                      <option value="non_monster_vehicle">Gegen Nicht-Fzg/Mon</option>
                                      <option value="infantry">Gegen Infantry</option>
                                    </select>
                                  </div>
                                </div>

                                {/* Offensive & Defensive Numeric Modifiers */}
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                  {/* Offensive */}
                                  <div className="p-2.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] space-y-2">
                                    <div className="text-[11px] font-semibold text-amber-300">
                                      Offensiv-Modifikatoren
                                    </div>
                                    <div className="grid grid-cols-3 gap-2">
                                      {(
                                        [
                                          ['hitMod', 'Hit-Mod', -2, 2],
                                          ['woundMod', 'Wound-Mod', -2, 2],
                                          ['bsMod', 'BS/WS-Mod', -3, 3],
                                          ['apMod', 'AP-Mod (+)', -3, 3],
                                          ['dmgMod', 'Schaden +D', -2, 6],
                                          ['extraAttacks', 'Extra +A', 0, 10],
                                          ['extraStrength', 'Extra +S', 0, 10],
                                          ['addSustained', 'Sustained X', 0, 4],
                                        ] as const
                                      ).map(([field, label, min, max]) => (
                                        <div key={field}>
                                          <label
                                            htmlFor={`${baseId}-ab-${field}-${idx}`}
                                            className="block text-[10px] text-[#8C9DB5] mb-0.5"
                                          >
                                            {label}
                                          </label>
                                          <input
                                            id={`${baseId}-ab-${field}-${idx}`}
                                            type="number"
                                            min={min}
                                            max={max}
                                            value={eff[field] ?? 0}
                                            onChange={(e) => {
                                              const v = Number(e.target.value);
                                              updateAbilityEffect(idx, {
                                                [field]: v === 0 ? undefined : v,
                                              });
                                            }}
                                            className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-[#E6EDF5]"
                                          />
                                        </div>
                                      ))}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 pt-1">
                                      <div>
                                        <label
                                          htmlFor={`${baseId}-ab-rrh-${idx}`}
                                          className="block text-[10px] text-[#8C9DB5] mb-0.5"
                                        >
                                          Hit-Reroll
                                        </label>
                                        <select
                                          id={`${baseId}-ab-rrh-${idx}`}
                                          value={eff.rerollHits ?? 'none'}
                                          onChange={(e) =>
                                            updateAbilityEffect(idx, {
                                              rerollHits:
                                                e.target.value === 'none'
                                                  ? undefined
                                                  : (e.target.value as 'ones' | 'fails'),
                                            })
                                          }
                                          className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1 text-xs text-[#E6EDF5]"
                                        >
                                          <option value="none">Keiner</option>
                                          <option value="ones">1er</option>
                                          <option value="fails">Alle Fehlwürfe</option>
                                        </select>
                                      </div>
                                      <div>
                                        <label
                                          htmlFor={`${baseId}-ab-rrw-${idx}`}
                                          className="block text-[10px] text-[#8C9DB5] mb-0.5"
                                        >
                                          Wound-Reroll
                                        </label>
                                        <select
                                          id={`${baseId}-ab-rrw-${idx}`}
                                          value={eff.rerollWounds ?? 'none'}
                                          onChange={(e) =>
                                            updateAbilityEffect(idx, {
                                              rerollWounds:
                                                e.target.value === 'none'
                                                  ? undefined
                                                  : (e.target.value as 'ones' | 'fails'),
                                            })
                                          }
                                          className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1 text-xs text-[#E6EDF5]"
                                        >
                                          <option value="none">Keiner</option>
                                          <option value="ones">1er</option>
                                          <option value="fails">Alle Fehlwürfe</option>
                                        </select>
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap gap-3 pt-1">
                                      {(
                                        [
                                          ['addLethal', 'Lethal Hits'],
                                          ['addDev', 'Dev. Wounds'],
                                          ['addTwinLinked', 'Twin-Linked'],
                                          ['ignoresCover', 'Ignores Cover'],
                                          ['addLance', 'Lance'],
                                        ] as const
                                      ).map(([field, label]) => (
                                        <label
                                          key={field}
                                          className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer"
                                        >
                                          <input
                                            type="checkbox"
                                            checked={Boolean(eff[field])}
                                            onChange={(e) =>
                                              updateAbilityEffect(idx, {
                                                [field]: e.target.checked ? true : undefined,
                                              })
                                            }
                                            className="accent-amber-500 cursor-pointer"
                                          />
                                          <span>{label}</span>
                                        </label>
                                      ))}
                                    </div>
                                  </div>

                                  {/* Defensive */}
                                  <div className="p-2.5 rounded bg-[#0A0F1A] border border-[#1E2B3E] space-y-2">
                                    <div className="text-[11px] font-semibold text-cyan-300">
                                      Defensiv-Modifikatoren (gegen eingehende Angriffe)
                                    </div>
                                    <div className="grid grid-cols-3 gap-2">
                                      {(
                                        [
                                          ['defBsMod', 'Def BS (−1 Stealth)', -3, 3],
                                          ['defHitMod', 'Def Hit (−1)', -2, 2],
                                          ['defWoundMod', 'Def Wound (−1)', -2, 2],
                                          ['defApMod', 'Def AP (−1 AoC)', -3, 3],
                                          ['defSaveMod', 'Def Save (+1)', -2, 2],
                                          ['defDamageReduction', '−D Reduktion', 0, 4],
                                          ['defExtraWounds', 'Extra +W (Schild)', 0, 6],
                                        ] as const
                                      ).map(([field, label, min, max]) => (
                                        <div key={field}>
                                          <label
                                            htmlFor={`${baseId}-ab-${field}-${idx}`}
                                            className="block text-[10px] text-[#8C9DB5] mb-0.5"
                                          >
                                            {label}
                                          </label>
                                          <input
                                            id={`${baseId}-ab-${field}-${idx}`}
                                            type="number"
                                            min={min}
                                            max={max}
                                            value={eff[field] ?? 0}
                                            onChange={(e) => {
                                              const v = Number(e.target.value);
                                              updateAbilityEffect(idx, {
                                                [field]: v === 0 ? undefined : v,
                                              });
                                            }}
                                            className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-[#E6EDF5]"
                                          />
                                        </div>
                                      ))}
                                      <div>
                                        <label
                                          htmlFor={`${baseId}-ab-dinv-${idx}`}
                                          className="block text-[10px] text-[#8C9DB5] mb-0.5"
                                        >
                                          Invul-Override (2–6)
                                        </label>
                                        <input
                                          id={`${baseId}-ab-dinv-${idx}`}
                                          type="number"
                                          min={2}
                                          max={6}
                                          placeholder="—"
                                          value={eff.defInvOverride ?? ''}
                                          onChange={(e) =>
                                            updateAbilityEffect(idx, {
                                              defInvOverride:
                                                e.target.value === ''
                                                  ? undefined
                                                  : Number(e.target.value),
                                            })
                                          }
                                          className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-[#E6EDF5]"
                                        />
                                      </div>
                                      <div>
                                        <label
                                          htmlFor={`${baseId}-ab-dfnp-${idx}`}
                                          className="block text-[10px] text-[#8C9DB5] mb-0.5"
                                        >
                                          FNP-Override (2–6)
                                        </label>
                                        <input
                                          id={`${baseId}-ab-dfnp-${idx}`}
                                          type="number"
                                          min={2}
                                          max={6}
                                          placeholder="—"
                                          value={eff.defFnpOverride ?? ''}
                                          onChange={(e) =>
                                            updateAbilityEffect(idx, {
                                              defFnpOverride:
                                                e.target.value === ''
                                                  ? undefined
                                                  : Number(e.target.value),
                                            })
                                          }
                                          className="w-full bg-[#101826] border border-[#253347] rounded px-2 py-1 text-xs font-mono text-[#E6EDF5]"
                                        />
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap gap-3 pt-1">
                                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(eff.defHalveDamage)}
                                          onChange={(e) =>
                                            updateAbilityEffect(idx, {
                                              defHalveDamage: e.target.checked ? true : undefined,
                                            })
                                          }
                                          className="accent-cyan-500 cursor-pointer"
                                        />
                                        <span>Schaden halbieren (½ D)</span>
                                      </label>
                                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(eff.requiresDamagedState)}
                                          onChange={(e) =>
                                            updateAbilityEffect(idx, {
                                              requiresDamagedState: e.target.checked
                                                ? true
                                                : undefined,
                                            })
                                          }
                                          className="accent-amber-500 cursor-pointer"
                                        />
                                        <span>Nur wenn angeschlagen</span>
                                      </label>
                                    </div>
                                  </div>
                                </div>

                                {/* Summary */}
                                <div>
                                  <label
                                    htmlFor={`${baseId}-ab-sum-${idx}`}
                                    className="block text-[11px] text-[#8C9DB5] mb-1"
                                  >
                                    Kurzbeschreibung (wird automatisch generiert, optional anpassbar)
                                  </label>
                                  <input
                                    id={`${baseId}-ab-sum-${idx}`}
                                    type="text"
                                    value={eff.summary}
                                    onChange={(e) => {
                                      setAbilities((prev) =>
                                        prev.map((a, i) =>
                                          i === idx && a.effect
                                            ? {
                                                ...a,
                                                customSummary: true,
                                                effect: { ...a.effect, summary: e.target.value },
                                              }
                                            : a
                                        )
                                      );
                                    }}
                                    className="w-full bg-[#101826] border border-[#253347] rounded px-2.5 py-1.5 text-xs font-mono text-amber-200"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 4: KEYWORDS */}
            {tab === 'keywords' && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg bg-[#0A0F1A] border border-[#253347] text-[#E6EDF5]"
                    >
                      <span>{kw}</span>
                      <button
                        type="button"
                        onClick={() => setKeywords((prev) => prev.filter((k) => k !== kw))}
                        aria-label={`Keyword ${kw} entfernen`}
                        className="text-[#6E8099] hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>

                <div className="flex items-end gap-2 max-w-md">
                  <div className="flex-1">
                    <label
                      htmlFor={`${baseId}-new-kw`}
                      className="block text-xs text-[#8C9DB5] mb-1"
                    >
                      Neues Keyword hinzufügen
                    </label>
                    <input
                      id={`${baseId}-new-kw`}
                      type="text"
                      placeholder="z. B. Infantry, Monster, Fly, Dark Angels"
                      value={newKeyword}
                      onChange={(e) => setNewKeyword(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleAddKeyword();
                        }
                      }}
                      className="w-full bg-[#0A0F1A] border border-[#253347] rounded-lg px-3 py-1.5 text-xs text-[#E6EDF5]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddKeyword}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#101826] border border-[#253347] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Hinzufügen
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="px-4 sm:px-5 py-3 border-t border-[#1E2B3E] bg-[#0A101C] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2">
              {datasheet.hasManualOverride &&
                (!confirmReset ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmReset(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-500/10 border border-red-500/35 text-red-300 hover:bg-red-500/20 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Auf Wahapedia zurücksetzen
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleConfirmReset}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                    >
                      Wirklich zurücksetzen
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="px-2.5 py-1.5 text-xs rounded-lg bg-[#101826] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
                    >
                      Abbrechen
                    </button>
                  </div>
                ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#101826] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#0A0F1A] transition-colors cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Speichere…' : 'Änderungen speichern'}
              </button>
            </div>
          </div>
        </form>
      )}
    </dialog>
  );
};
