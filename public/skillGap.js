// =============================================================================
// SKILL GAP ANALYSIS: the browser side
// =============================================================================
// The server side, with the full requirements and how they are met, is in
// skillGap.js at the project root. This file:
//   - Requirement 1: after the matching jobs load, picks the top 10 and sends
//     them to the server, which passes them to the Gemini Agent
//   - Requirement 4: shows the agent's answer in bullet form, "Skills to work on"
//
// It uses the Job Matches page's own variables and helpers from index.html:
// jobMatches, matchesState, API_BASE, authHeaders and escapeHtml.
// =============================================================================

let skillGap = { state: 'idle', skills: [], error: '', jobs: 0 }; // idle | loading | ready | error
let skillGapRequest = 0; // only the newest request's answer is shown
let skillGapJobIds = ''; // the 10 jobs last sent, so the same ones aren't sent twice

// Requirement 1: called by index.html right after the matching jobs load
async function loadSkillGap() {
  // The 10 best-scoring matches (the list on screen may be sorted by date instead)
  const top = [...jobMatches].sort((a, b) => b.score - a.score).slice(0, 10);
  const ids = top.map(job => job.id).join(',');
  if (!top.length) {
    skillGap = { state: 'idle', skills: [], error: '', jobs: 0 };
    skillGapJobIds = '';
    return renderSkillGap();
  }
  if (ids === skillGapJobIds && skillGap.state !== 'error') return renderSkillGap();
  skillGapJobIds = ids;

  const request = ++skillGapRequest;
  skillGap = { state: 'loading', skills: [], error: '', jobs: top.length };
  renderSkillGap();
  try {
    // Only the job ids are sent; the server reads the resume and the full job
    // descriptions itself and sends them to Gemini (Requirements 2 and 3)
    const res = await fetch(`${API_BASE}/api/jobs/skill-gap`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ job_ids: top.map(job => job.id) })
    });
    const data = await res.json();
    if (request !== skillGapRequest) return;
    skillGap = res.ok
      ? { state: 'ready', skills: data.skills || [], error: '', jobs: data.jobs_compared }
      : { state: 'error', skills: [], error: data.error || 'Could not get skill suggestions.', jobs: top.length };
  } catch {
    if (request !== skillGapRequest) return;
    skillGap = { state: 'error', skills: [], error: 'Server error. Please ensure your Express backend is running.', jobs: top.length };
  }
  renderSkillGap();
}

// Requirement 4: the missing skills as a bulleted list
function renderSkillGap() {
  const box = document.getElementById('skill-gap');
  box.classList.toggle('hidden', skillGap.state === 'idle' || matchesState !== 'ready' || !jobMatches.length);

  const heading = `
    <h3 class="font-bold text-ink">Skills to work on</h3>
    <p class="text-xs text-slate-500 mt-0.5">What your top ${skillGap.jobs} matches ask for that your resume doesn't show yet. Suggested by Gemini.</p>`;

  if (skillGap.state === 'loading') {
    box.innerHTML = `${heading}
      <div class="flex items-center gap-3 mt-4" role="status">
        <span class="w-4 h-4 rounded-full border-2 border-primary/25 border-t-primary animate-spin" aria-hidden="true"></span>
        <span class="text-sm text-primary">Comparing your resume with your top matches...</span>
      </div>`;
  } else if (skillGap.state === 'error') {
    box.innerHTML = `${heading}
      <p class="text-sm text-red-600 mt-3">${escapeHtml(skillGap.error)}</p>
      <button onclick="skillGapJobIds = ''; loadSkillGap()" class="btn-secondary text-xs mt-3">Try again</button>`;
  } else if (!skillGap.skills.length) {
    box.innerHTML = `${heading}<p class="text-sm text-slate-600 mt-3">No clear gaps: your resume already covers what these jobs ask for.</p>`;
  } else {
    // One bullet per skill: "Docker (6 of 10 jobs): why it matters"
    box.innerHTML = `${heading}
      <ul class="list-disc pl-5 mt-3 space-y-1.5 text-sm text-slate-700">
        ${skillGap.skills.map(item => `
          <li>
            <b class="text-ink">${escapeHtml(item.skill)}</b>${item.jobs_asking
              ? ` <span class="text-xs text-slate-400">(${item.jobs_asking} of ${skillGap.jobs} jobs)</span>` : ''}${item.why
              ? `: ${escapeHtml(item.why)}` : ''}
          </li>`).join('')}
      </ul>`;
  }
}
