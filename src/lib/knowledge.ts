// NurseCare handbook used by Ask NurseCare's document search (RAG). Every statement here restates
// what the product already does or promises (How it works, capacity rules, privacy settings);
// edit this text, bump KNOWLEDGE_VERSION, and the server re-embeds it on the next question.
import { RECOVERY_BUFFER_MINUTES, SAFE_PATIENT_LOAD } from "./capacity";
import { ANSWER_TIMEOUT_MS, MAX_ATTEMPTS } from "./auto-assign";

export const KNOWLEDGE_VERSION = "2026-12-11.1";

export interface KnowledgeDoc { id: string; title: string; body: string }

export const HANDBOOK: KnowledgeDoc[] = [
  {
    id: "privacy",
    title: "Privacy and who sees what",
    body: `
## What managers see
Managers and charge nurses see only a capacity colour (Available, Limited or At capacity) and short reasons such as "10 patients, 2 missed breaks". They never see heart rate, heart-rate variability or stress numbers.

## What the nurse sees
Each nurse can see her own stress and wellbeing details in her own report. Stress and wellbeing details in reports are visible only to the nurse herself, unless she agrees to share a simple "high strain" flag.

## What the data is never used for
Stress and health data are never used for performance reviews or discipline. NurseCare supports fair work sharing and rest; it is not a surveillance or punishment tool.

## Consent and deleting data
Nurses opt in to wearing a band. They can see and delete their own data.

## Separation between hospitals
Each hospital's data is kept separate at the database level: every record carries its hospital, and database rules stop one hospital from reading another's data.

## Phone notifications
Phone notifications never show message content on the lock screen, only "Tap to open".

## Ask NurseCare and outside AI
Ask NurseCare runs on the demo workspace with fictional nurses only, so no real hospital data is sent to the outside AI service. Its tools can only read; it cannot send requests or change anything.`,
  },
  {
    id: "band",
    title: "The wristband and the AI stress model",
    body: `
## The band
At the start of a shift the nurse picks up a low-cost band from the ward's shared pool. It measures heart rate, the small changes between heartbeats, skin response (EDA), skin temperature and movement. Readings go to her phone and then to the server.

## No data is never "fine"
If the band is taken off or stops sending, the system shows "no data", never "fine".

## Personal baseline (calibration)
First the AI records a period of calm signals as her personal baseline. Everyone's normal heart rate is different, so a nurse is compared with herself, not with an average person. Until calibration is complete, no stress result is shown.

## Stress results every minute
After calibration, the AI checks the latest window of signals about every minute. Its states are NORMAL, ALERT (an early warning) and HIGH_STRESS. NurseCare shows ALERT as moderate stress and HIGH_STRESS as high stress.

## Not a diagnosis
Stress levels are estimates from a model, not a medical diagnosis. The model learned the human stress response from general stress research data and was checked against real hospital nurses.

## Fitting the model to a hospital
When a hospital joins, nurses on one ward wear bands for 2 to 4 weeks and answer a quick one-tap "How stressed are you?" a few times per shift, so the AI can be fine-tuned for that hospital. Hospitals can combine what each model learned without any raw nurse data leaving its hospital.

## Always-on demo
In the demo, five fictional nurses (Ayesha, Rahim, Fatema, Karim and Salma) wear simulated bands. A scheduler sends their simulated readings to the real AI model every minute, so their results change during the day without anyone running the simulation.`,
  },
  {
    id: "capacity",
    title: "Capacity colours: stress plus workload",
    body: `
## Why workload counts too
Stress alone is not enough: a calm nurse with 12 patients still cannot take more. So NurseCare combines stress with workload into one capacity score from 0 to 100.

## What counts as workload
Patients (very sick, high-acuity patients count double; about ${SAFE_PATIENT_LOAD} weighted patients is a full load), pending tasks, hours on shift beyond 8, and missed breaks.

## The colours
Available (green): score 60 or more, has room for new work. Limited (amber): score 35 to 59, can take light work. At capacity (red): below 35, should not get new work. High stress is never shown as Available, whatever the workload. If both stress and workload are missing, the status is "No data".

## Ward strain
Each ward shows Stable, Elevated, High or Critical. A ward is Critical when no nurse on duty is Available or half of them are At capacity; then the nursing supervisor is told to send a float nurse or call overtime.`,
  },
  {
    id: "assignment",
    title: "How work is assigned fairly",
    body: `
## Who is left out
When a new admission or call for help comes in, NurseCare leaves out nurses who are At capacity, have no current data, are resting, are on another ward, are off duty, are missing a needed skill, or asked for the help themselves.

## How the rest are ranked
The remaining nurses are ranked by how much room they have. A nurse who has already done more heavy work today than the ward average is ranked lower, so the same good nurses are not always loaded up. Rising stress lowers the rank; easing stress raises it a little.

## When nobody has room
If nobody suitable has room, NurseCare does not overload someone: it tells the supervisor to send a float nurse instead.

## The charge nurse decides
Recommendations are suggestions. The charge nurse always makes the final decision.

## Automatic request with fallback
On Request a nurse, the request goes to the best nurse's phone. If she declines or does not answer within ${Math.round(ANSWER_TIMEOUT_MS / 60000)} minutes, it moves to the next best nurse, up to ${MAX_ATTEMPTS} nurses, and then escalates to the charge nurse.`,
  },
  {
    id: "rest",
    title: "Rest and recovery",
    body: `
## Recovery buffer
After a hard event, such as a period at capacity or an SOS, the charge nurse can give ${RECOVERY_BUFFER_MINUTES} minutes of rest. During rest the nurse is not asked for urgent or heavy work; routine light tasks are still allowed. The Ward now page shows a live countdown.

## Ending rest early
The nurse can say she is ready, which ends the rest early.

## Missed breaks
Missed breaks raise a nurse's workload and lower her capacity, so a nurse who has skipped breaks is less likely to be given more work.`,
  },
  {
    id: "reports-alerts",
    title: "Reports, alerts and safety",
    body: `
## Nurse reports
NurseCare writes a report for each nurse every week and month, or on demand for any period, with a PDF download. Managers see workload and duty: hours, overtime, heavy work compared with the ward, and requests answered on time.

## Live alerts
Important changes, such as a nurse's stress rising or a ward becoming Critical, pop up with a sound on every page and appear in the Live feed.

## SOS
If a nurse faces an aggressive situation, she confirms an SOS on her band or phone. The charge nurse and security are alerted first, then colleagues with room on the same ward.

## Patient call (planned)
Patients will scan a QR code at the bed to ask for help. The nurse closes the request at the bed and the patient confirms. This shows whether a slow response was a staffing problem or a duty problem.`,
  },
];

export interface KnowledgeChunk { id: string; doc: string; title: string; section: string; content: string; context: string }

/**
 * Section-based chunking: each "## " section is one chunk (split further at paragraph breaks if a
 * section ever grows past maxChars). Each chunk carries a context header naming its document and
 * section, which is embedded with it so a short section still finds the right questions.
 */
export function chunkHandbook(docs: KnowledgeDoc[] = HANDBOOK, maxChars = 900): KnowledgeChunk[] {
  const out: KnowledgeChunk[] = [];
  for (const d of docs) {
    const sections = d.body.split(/\n## /).map((s) => s.replace(/^## /, "").trim()).filter(Boolean);
    sections.forEach((s, i) => {
      const [heading, ...rest] = s.split("\n");
      const text = rest.join("\n").trim();
      const parts: string[] = [];
      let cur = "";
      for (const p of text.split(/\n\s*\n/)) {
        if (cur && (cur + "\n\n" + p).length > maxChars) { parts.push(cur); cur = p; } else cur = cur ? `${cur}\n\n${p}` : p;
      }
      if (cur) parts.push(cur);
      parts.forEach((content, j) => out.push({
        id: `${d.id}-${i}${parts.length > 1 ? `-${j}` : ""}`,
        doc: d.id,
        title: d.title,
        section: heading!.trim(),
        content,
        context: `NurseCare handbook. Document: ${d.title}. Section: ${heading!.trim()}.`,
      }));
    });
  }
  return out;
}
