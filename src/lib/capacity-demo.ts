/**
 * Fictional shift used ONLY in the demo workspace: several nurses per ward with sample workload,
 * so capacity colours, recommendations and ward strain can be shown. Never used for live records.
 */
import type { NurseState, Workload } from "./capacity";
import { startRecoveryBuffer } from "./capacity";

const w = (patients: number, highAcuity: number, pendingTasks: number, hoursOnShift: number, missedBreaks: number, heavyTasksToday: number): Workload =>
  ({ patients, highAcuity, pendingTasks, hoursOnShift, missedBreaks, heavyTasksToday });

export function demoShift(now = Date.now()): NurseState[] {
  return [
    // ICU: strained, one nurse protected after a red period
    { id: "nurse-001", name: "Demo Nurse Ayesha", ward: "ICU", onDuty: true, stress: "high", trend: "rising", workload: w(3, 2, 4, 9, 2, 4), skills: ["ventilator"] },
    { id: "demo-icu-2", name: "Demo Nurse Rina", ward: "ICU", onDuty: true, stress: "moderate", trend: "falling", workload: w(2, 1, 1, 5, 0, 1), skills: ["ventilator"], protectedUntil: startRecoveryBuffer(now - 10 * 60_000) },
    { id: "demo-icu-3", name: "Demo Nurse Shirin", ward: "ICU", onDuty: true, stress: "normal", trend: "steady", workload: w(2, 1, 1, 4, 0, 1), skills: ["ventilator"] },
    { id: "demo-icu-4", name: "Demo Nurse Tanvir", ward: "ICU", onDuty: true, stress: "moderate", trend: "steady", workload: w(3, 1, 2, 7, 1, 3) },
    // Emergency: busy
    { id: "nurse-002", name: "Demo Nurse Rahim", ward: "Emergency", onDuty: true, stress: "normal", trend: "steady", workload: w(4, 1, 2, 6, 0, 3) },
    { id: "demo-er-2", name: "Demo Nurse Mitu", ward: "Emergency", onDuty: true, stress: "moderate", trend: "rising", workload: w(5, 2, 3, 8, 1, 2) },
    { id: "demo-er-3", name: "Demo Nurse Jamal", ward: "Emergency", onDuty: true, stress: "normal", trend: "falling", workload: w(3, 0, 1, 3, 0, 0) },
    // General ward: overloaded, nobody green
    { id: "nurse-005", name: "Demo Nurse Salma", ward: "General", onDuty: true, stress: "moderate", trend: "rising", workload: w(10, 2, 5, 10, 2, 3) },
    { id: "demo-gen-2", name: "Demo Nurse Popy", ward: "General", onDuty: true, stress: "high", trend: "steady", workload: w(11, 1, 4, 9, 2, 2) },
    { id: "demo-gen-3", name: "Demo Nurse Hasan", ward: "General", onDuty: true, stress: "moderate", trend: "steady", workload: w(9, 1, 3, 7, 1, 2) },
    // Pediatrics and Surgery: calm
    { id: "nurse-003", name: "Demo Nurse Fatema", ward: "Pediatrics", onDuty: true, stress: "normal", trend: "steady", workload: w(4, 0, 1, 4, 0, 1), skills: ["paediatric"] },
    { id: "demo-ped-2", name: "Demo Nurse Lipi", ward: "Pediatrics", onDuty: true, stress: "normal", trend: "steady", workload: w(3, 0, 0, 2, 0, 0), skills: ["paediatric"] },
    { id: "nurse-004", name: "Demo Nurse Karim", ward: "Surgery", onDuty: true, stress: "moderate", trend: "falling", workload: w(4, 1, 2, 6, 0, 2) },
    { id: "demo-sur-2", name: "Demo Nurse Nadia", ward: "Surgery", onDuty: true, stress: "normal", trend: "steady", workload: w(3, 0, 1, 5, 0, 1) },
  ];
}
