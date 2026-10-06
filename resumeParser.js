// Turns plain resume text into structured data: candidate info, skills,
// education, and work experience. Resumes have no fixed format, so this is
// heuristic: it finds section headings, then reads each section line by line.

const SECTION_HEADINGS = {
  summary: /^(professional |career )?(summary|profile|objective|about me|about)$/,
  skills: /^(technical |core |key |relevant )?(skills|competencies|technologies|skills (& |and )?(tools|technologies|abilities|interests))$|^tools (& |and )?technologies$/,
  education: /^(education|academic background|education (& |and )?(training|certifications))$/,
  experience: /^((professional|work|relevant|employment) )?(experience|history)$|^(employment|work) history$/,
  projects: /^(academic |personal |selected |technical )?projects$/,
  certifications: /^(certifications?|licenses?( (& |and )?certifications)?)$/,
  other: /^(awards?|honors?( (& |and )?awards)?|volunteer( experience| work)?|leadership( experience)?|activities|extracurricular activities|interests|publications|references|languages)$/
};

const BULLET = /^[•▪◦●○■□◆►▸‣⁃*·–—-]\s*/;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}/\\d{4}|(?:spring|summer|fall|winter)\\s+\\d{4}|\\d{4})`;
const DATE_RANGE = new RegExp(`(${DATE})\\s*(?:-|–|—|to)\\s*(${DATE}|present|current|now)`, 'i');
const SINGLE_DATE = new RegExp(`(?:expected\\s+|graduat\\w*:?\\s+)?(${DATE})`, 'i');
const CURRENT = /^(present|current|now)$/i;

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
const PHONE = /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const LINKEDIN = /(https?:\/\/)?(www\.)?linkedin\.com\/in\/[\w-]+\/?/i;
const GITHUB = /(https?:\/\/)?(www\.)?github\.com\/[\w-]+\/?/i;
const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';
const CITY_STATE = new RegExp(`\\b([A-Z][a-zA-Z.]+(?: [A-Z][a-zA-Z.]+){0,2},\\s*(?:${STATES}))\\b`);
const REMOTE = /\b(remote|hybrid)\b/i;

const JOB_TITLE = /\b(engineer|developer|programmer|intern|internship|manager|analyst|assistant|specialist|consultant|designer|coordinator|associate|lead|director|scientist|administrator|technician|architect|officer|representative|tutor|teacher|instructor|researcher|president|owner|founder|cashier|clerk|server|volunteer|supervisor|advisor|agent|accountant|fellow)\b/i;
const INSTITUTION = /\b(university|college|institute|school|academy|polytechnic)\b/i;
const DEGREE = /\b(bachelor'?s?|master'?s?|associate'?s?|doctor(ate)?|ph\.?\s?d\.?|mba|b\.?\s?s\.?c?|b\.?\s?a\.?|m\.?\s?s\.?c?|m\.?\s?a\.?|b\.?\s?eng|m\.?\s?eng|diploma|certificate|high school|ged)\b/i;
const GPA = /\bgpa:?\s*([0-4]\.\d{1,2})(\s*\/\s*4\.0+)?/i;

const clean = (text) => text.replace(/\s+/g, ' ').trim();

// "W O R K   H I S T O R Y" -> "WORK HISTORY" (some PDFs letter-space their headings)
const collapseSpacedLetters = (line) => (/^\s*([A-Za-z&]\s+)+[A-Za-z]:?\s*$/.test(line)
  ? line.trim().split(/\s{2,}/).map((word) => word.replace(/\s/g, '')).join(' ')
  : line);

// "JANE DOE" -> "Jane Doe"
const titleCase = (text) => (text === text.toUpperCase()
  ? text.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (match, sep, letter) => sep + letter.toUpperCase())
  : text);

const headingFor = (line) => {
  if (line.length > 60) return null;
  const normalized = line.toLowerCase().replace(/[:\s]+$/, '').replace(/\s+/g, ' ').trim();
  for (const [section, pattern] of Object.entries(SECTION_HEADINGS)) {
    if (pattern.test(normalized)) return section;
  }
  return null;
};

// Splits the text into { header: [...lines before any heading], sections: { name: [lines] } }
const splitSections = (text) => {
  const header = [];
  const sections = {};
  let current = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = clean(collapseSpacedLetters(rawLine));
    if (!line) continue;
    const section = headingFor(line);
    if (section) {
      current = section;
      sections[current] = sections[current] || [];
    } else if (current) {
      sections[current].push(line);
    } else {
      header.push(line);
    }
  }
  return { header, sections };
};

// Groups section lines into entries: each entry is some header lines
// (title, company, dates) followed by bullet points. `isNewEntry(text, current)`
// lets a section start a new entry even when the previous one had no bullets.
const splitEntries = (lines, isNewEntry = () => false) => {
  const entries = [];
  let current = null;

  for (const line of lines) {
    const isBullet = BULLET.test(line);
    const text = line.replace(BULLET, '').trim();
    if (!text) continue;

    if (!isBullet && current && current.body.length) {
      // A wrapped bullet continues on a line with no bullet glyph
      const lastBody = current.body[current.body.length - 1];
      const isContinuation = /^[a-z(]/.test(text) ||
        (!DATE_RANGE.test(text) && text.length > 60 && !/[.!?]$/.test(lastBody));
      if (isContinuation) {
        current.body[current.body.length - 1] = `${lastBody} ${text}`;
        continue;
      }
    }

    const startsEntry = !current || (!isBullet && (current.body.length > 0 || isNewEntry(text, current)));
    if (startsEntry) {
      current = { header: [], body: [] };
      entries.push(current);
    }
    (isBullet ? current.body : current.header).push(text);
  }
  return entries;
};

// Pulls a date range (or single date) out of an entry's header lines
const extractDates = (headerLines) => {
  for (let i = 0; i < headerLines.length; i++) {
    const range = headerLines[i].match(DATE_RANGE);
    if (range) {
      headerLines[i] = clean(headerLines[i].replace(range[0], ' '));
      const end = CURRENT.test(range[2]) ? null : range[2];
      return { start_date: range[1], end_date: end, is_current: end === null };
    }
  }
  for (let i = 0; i < headerLines.length; i++) {
    const single = headerLines[i].match(SINGLE_DATE);
    if (single) {
      headerLines[i] = clean(headerLines[i].replace(single[0], ' '));
      return { start_date: null, end_date: single[1], is_current: false };
    }
  }
  return { start_date: null, end_date: null, is_current: false };
};

// Pulls "City, ST" (or Remote/Hybrid) out of an entry's header lines
const extractLocation = (headerLines) => {
  for (let i = 0; i < headerLines.length; i++) {
    const match = headerLines[i].match(CITY_STATE) || headerLines[i].match(REMOTE);
    if (match) {
      headerLines[i] = clean(headerLines[i].replace(match[0], ' '));
      return match[0];
    }
  }
  return null;
};

const headerParts = (headerLines, separator) => headerLines
  .flatMap((line) => line.split(separator))
  .map((part) => clean(part.replace(/^[,|•·–—()-]+|[,|•·–—()-]+$/g, '')))
  .filter(Boolean);

// Same pattern appearing twice in an entry's header means a new entry began
const repeats = (pattern) => (text, current) => pattern.test(text) && current.header.some((line) => pattern.test(line));

const parseExperience = (lines) => splitEntries(lines, repeats(DATE_RANGE)).map(({ header, body }) => {
  const headerLines = [...header];
  const dates = extractDates(headerLines);
  const location = extractLocation(headerLines);
  const parts = headerParts(headerLines, /\s+[|•·—–@]\s+|\s+-\s+|\s+at\s+|,\s+/);

  let title = parts.find((part) => JOB_TITLE.test(part)) || null;
  let company = parts.find((part) => part !== title) || null;
  if (!title && parts.length) {
    title = parts[0];
    company = parts[1] || null;
  }

  return {
    job_title: title,
    company,
    location,
    ...dates,
    description: body.join('\n') || null
  };
}).filter((entry) => entry.job_title || entry.company);

const isNewSchool = (text, current) => repeats(INSTITUTION)(text, current) || repeats(DEGREE)(text, current);

const parseEducation = (lines) => splitEntries(lines, isNewSchool).map(({ header, body }) => {
  const headerLines = [...header];
  let gpa = null;
  const allLines = [...headerLines, ...body];
  for (const line of allLines) {
    const match = line.match(GPA);
    if (match) {
      gpa = match[1];
      break;
    }
  }

  const dates = extractDates(headerLines);
  extractLocation(headerLines);
  const parts = headerParts(headerLines.map((line) => line.replace(GPA, ' ')), /\s+[|•·—–]\s+|\s+-\s+|,\s+/);
  const institution = parts.find((part) => INSTITUTION.test(part)) || null;
  const degreeText = parts.find((part) => part !== institution && DEGREE.test(part)) || null;

  // "Bachelor of Arts in Economics" -> degree "Bachelor of Arts", field "Economics"
  let degree = degreeText;
  let field = null;
  const fieldMatch = degreeText && degreeText.match(/^(.*?)\s+in\s+(.+)$/);
  if (fieldMatch) {
    degree = clean(fieldMatch[1]);
    field = clean(fieldMatch[2]);
  }

  return {
    institution,
    degree,
    field_of_study: field,
    start_date: dates.start_date,
    end_date: dates.end_date,
    gpa,
    details: body.filter((line) => !GPA.test(line) || line.replace(GPA, '').trim().length > 3).join('\n') || null
  };
}).filter((entry) => entry.institution || entry.degree);

// Accepts both "Languages: Python, Java" lines and plain comma/bullet lists
const parseSkills = (lines) => {
  const skills = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(BULLET, '');
    const labelled = line.match(/^([A-Za-z][A-Za-z &/]{1,30}):\s*(.+)$/);
    const category = labelled ? clean(labelled[1]) : null;
    const items = (labelled ? labelled[2] : line).split(/[,;|•·]/);
    for (const item of items) {
      const name = clean(item.replace(/^and\s+/i, '').replace(/[.]$/, ''));
      if (name.length > 1 && name.length <= 40) skills.push({ name, category });
    }
  }
  return skills;
};

const parseCandidate = (headerLines, allText) => {
  const header = headerLines.slice(0, 8);
  const headerText = header.join(' | ');

  const name = header
    .flatMap((line) => line.split(/\s*[|•·]\s*/))
    .map(clean)
    .find((part) => /^[A-Za-z][A-Za-z.'-]*( [A-Za-z][A-Za-z.'-]*){1,3}$/.test(part) && !CITY_STATE.test(part)) || null;

  const find = (pattern, text = headerText) => {
    const match = text.match(pattern);
    return match ? match[0] : null;
  };
  const location = headerText.match(CITY_STATE);

  return {
    full_name: name && titleCase(name),
    email: find(EMAIL) || find(EMAIL, allText),
    phone: find(PHONE),
    location: location ? location[1] : null,
    linkedin_url: find(LINKEDIN) || find(LINKEDIN, allText),
    github_url: find(GITHUB) || find(GITHUB, allText)
  };
};

// Returns { candidate, skills, education, experience, sections }.
// `sections` keeps the raw text of every section so it can be embedded too.
const parseResume = (text) => {
  const { header, sections } = splitSections(text || '');
  const candidate = parseCandidate(header, text || '');
  candidate.summary = sections.summary ? clean(sections.summary.join(' ')) : null;

  return {
    candidate,
    skills: parseSkills(sections.skills || []),
    education: parseEducation(sections.education || []),
    experience: parseExperience(sections.experience || []),
    sections: Object.fromEntries(Object.entries(sections).map(([name, lines]) => [name, lines.join('\n')]))
  };
};

module.exports = { parseResume };
