import React from 'react';
import { TacticalUnitRole } from '../../analytics/listCheck';
import { ROLE_TEXT, strongText, UnitRoles } from '../../battlefield/roles';

/** Farben wie in der Einheitentabelle des Listen-Checks. */
const ROLE_COLOR: Record<TacticalUnitRole, string> = {
  'Hammer & Anvil': 'text-indigo-200',
  Hammer: 'text-amber-300',
  Anvil: 'text-emerald-300',
  Bruiser: 'text-sky-300',
  Utility: 'text-slate-300',
};

/** Eine Zeile für die Einheitenliste. */
export const RoleLine: React.FC<{ roles: UnitRoles }> = ({ roles }) => (
  <span className="block truncate text-[10px] text-[#8C9DB5]">
    <span className={ROLE_COLOR[roles.role]}>{roles.role}</span> · {strongText(roles)}
  </span>
);

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex gap-2">
    <dt className="w-20 shrink-0 text-[#8C9DB5]">{label}</dt>
    <dd className="min-w-0 text-[#CBD5E1]">{children}</dd>
  </div>
);

/** Rollen, Aufgaben und Grund der Aufstellung für das Datasheet. */
export const RoleBox: React.FC<{ roles: UnitRoles | undefined; oc: number; plan?: string }> = ({ roles, oc, plan }) => {
  if (!roles && !plan) return null;
  return (
    <dl className="rounded-lg border border-[#1E2B3E] bg-[#0A0F1A] p-2.5 space-y-1 text-[11px] leading-relaxed">
      {plan && <Row label="Warum hier"><span className="text-amber-200">{plan}</span></Row>}
      {roles && (
        <>
          <Row label="Rolle">
            <span className={`font-semibold ${ROLE_COLOR[roles.role]}`}>{roles.role}</span>: {ROLE_TEXT[roles.role]}
          </Row>
          <Row label="Schaden">{strongText(roles)}</Row>
          <Row label="Aufgaben">{roles.jobs.join(' · ')}</Row>
          <Row label="Preisklasse">{roles.tier.name} ({roles.tier.range}), kostet {roles.pts} Pkt.</Row>
          <Row label="OC gesamt">{oc}</Row>
        </>
      )}
    </dl>
  );
};
