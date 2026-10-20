// Turns plain resume text into structured data: candidate info, skills,
// education, and work experience. Resumes have no fixed format, so this is
// heuristic: it finds section headings, then reads each section line by line.

const SECTION_HEADINGS = {
  summary: /^(professional |career |personal )?(summary|profile|objective|about me|about|overview|introduction)$/,
  skills: /^(technical |core |key |relevant |professional )?(skills|competencies|technologies|proficiencies|expertise|skill set|skillset|toolbox|tech stack|skills (& |and )?(tools|technologies|abilities|interests|expertise))$|^tools (& |and )?technologies$|^tools$/,
  education: /^(education|academic background|academics|academic history|qualifications|education (& |and )?(training|certifications|qualifications))$/,
  experience: /^((professional|work|relevant|employment|industry|career) )?(experience|history)$|^(employment|work|career|professional) history$|^employment$|^work$|^positions held$/,
  projects: /^(academic |personal |selected |technical )?projects$/,
  certifications: /^(certifications?|licenses?( (& |and )?certifications)?)$/,
  affiliations: /^(professional |leadership (& |and ))?(affiliations|memberships)$|^organizations$/,
  other: /^(awards?|honors?( (& |and )?awards)?|volunteer( experience| work)?|leadership( experience)?|activities|extracurricular activities|interests|publications|references|languages)$/
};

// Word/PDF bullets from symbol fonts arrive as private-use characters (e.g. U+F0B7)
const PRIVATE_USE_BULLET = /^[\uE000-\uF8FF]\s*/;
const BULLET = /^[•▪◦●○■□◆►▸‣⁃*·–—-]\s*/;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}/\\d{4}|(?:spring|summer|fall|winter)\\s+\\d{4}|\\d{4})`;
const DATE_RANGE = new RegExp(`(${DATE})\\s*(?:-|–|—|to)\\s*(${DATE}|present|current|now|today|ongoing)`, 'i');
const SINGLE_DATE = new RegExp(`(?:expected\\s+)?(?:graduat\\w*:?\\s+)?(${DATE})`, 'i');
const CURRENT = /^(present|current|now|today|ongoing)$/i;

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
// US numbers like (980) 939-2240, or international like +44 20 7946 0958
const PHONE = /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b|\+\d{1,3}[\s.-]?\(?\d{1,4}\)?([\s.-]?\d{2,4}){2,4}\b/;
const LINKEDIN = /(https?:\/\/)?(www\.)?linkedin\.com\/in\/[\w-]+\/?/i;
const GITHUB = /(https?:\/\/)?(www\.)?github\.com\/[\w-]+\/?/i;
const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';
const COUNTRIES = 'UK|U\\.K\\.|United Kingdom|England|Scotland|Ireland|USA|U\\.S\\.A\\.|United States|Canada|India|Germany|France|Spain|Italy|Netherlands|Australia|New Zealand|Singapore|Japan|China|Mexico|Brazil|Nigeria|Kenya|Pakistan|Bangladesh|Philippines|UAE|ON|BC|QC|AB';
const CITY_STATE = new RegExp(`\\b([A-Z][a-zA-Z.]+(?: [A-Z][a-zA-Z.]+){0,2},\\s*(?:${STATES}|${COUNTRIES}))\\b`);
const REMOTE = /\b(remote|hybrid)\b/i;

const JOB_TITLE = /\b(engineer|developer|programmer|intern|internship|manager|analyst|assistant|specialist|consultant|designer|coordinator|associate|lead|director|scientist|administrator|technician|architect|officer|representative|tutor|teacher|instructor|researcher|president|owner|founder|cashier|clerk|server|volunteer|supervisor|advisor|agent|accountant|fellow|barista|paralegal|counselor|counsellor|nurse|therapist|pharmacist|physician|doctor|dentist|attorney|lawyer|editor|writer|reporter|producer|artist|photographer|chef|cook|bartender|host|hostess|driver|mechanic|electrician|operator|auditor|bookkeeper|recruiter|strategist|marketer|planner|buyer|receptionist|secretary|aide|caregiver|mentor|trainer|coach|leader|head|chief|vp|ceo|cto|cfo|coo|partner|principal|staff|apprentice|trainee|ambassador|captain|member|treasurer|chair)\b/i;
// Words that suggest a part of an entry header is the employer, not the title
const COMPANY_HINT = /\b(inc|llc|llp|ltd|plc|corp|corporation|co|company|group|bank|labs?|technologies|solutions|systems|consulting|partners|agency|hospital|clinic|university|college|school|foundation|organization|association|restaurant|cafe|store|studios?|media|ventures|holdings|services|camp|ymca|ngo)\b\.?/i;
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

// Fallback for headings not listed above, checked in this order so that e.g.
// "WORK & LEADERSHIP EXPERIENCE" is experience and "SKILLS & INTERESTS" is skills
const HEADING_KEYWORDS = [
  ['experience', /\b(experience|employment|work history|career history)\b/],
  ['education', /\b(education|academics?|degrees?)\b/],
  ['skills', /\b(skills|competencies|proficiencies|technologies|toolbox|tech stack|expertise)\b/],
  ['projects', /\bprojects\b/],
  ['certifications', /\b(certifications|licenses|licences)\b/],
  ['summary', /\b(summary|profile|objective)\b/],
  ['affiliations', /\b(affiliations|memberships|involvement|leadership|activities|volunteering)\b/],
  ['coursework', /\bcoursework\b/],
  ['other', /\b(awards|honors|honours|achievements|publications|interests|references|languages)\b/]
];

// A line that looks like a heading: short, no digits or contact details, and
// either ALL CAPS or ending in a colon ("Work History:")
const looksLikeHeading = (line) => line.length <= 45 && line.split(' ').length <= 5 &&
  !/[\d@|•]/.test(line) && (/:$/.test(line) || (/[A-Z]/.test(line) && line === line.toUpperCase()));

const headingFor = (line) => {
  if (line.length > 60) return null;
  const normalized = line.toLowerCase().replace(/[:\s]+$/, '').replace(/\s+/g, ' ').trim();
  for (const [section, pattern] of Object.entries(SECTION_HEADINGS)) {
    if (pattern.test(normalized)) return section;
  }
  if (looksLikeHeading(line)) {
    const match = HEADING_KEYWORDS.find(([, pattern]) => pattern.test(normalized));
    if (match) return match[0];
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

// Long, date-free prose (10+ words, no " | " style separators) rather than a title/company line
const isSentence = (text) => text.length > 60 && text.split(' ').length >= 10 &&
  !DATE_RANGE.test(text) && !SINGLE_DATE.test(text) && !/\s[|—–]\s/.test(text);

// Groups section lines into entries: each entry is some header lines
// (title, company, dates) followed by bullet points. `isNewEntry(text, current)`
// lets a section start a new entry even when the previous one had no bullets.
// `allowParagraphs` treats prose lines after a header as the description.
const splitEntries = (lines, isNewEntry = () => false, allowParagraphs = false) => {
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

    // A sentence-length line after the entry's header is a description written
    // as a paragraph instead of bullets (only for sections that ask for it)
    const isParagraph = allowParagraphs && !isBullet && current && current.header.length > 0 &&
      !current.body.length && isSentence(text);
    if (isParagraph) {
      current.body.push(text);
      continue;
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

// Closes or drops a "(" / ")" left without its partner, e.g. "EKUSH (Student Org" -> "EKUSH (Student Org)"
const balanceParens = (text) => {
  const opens = (text.match(/\(/g) || []).length;
  const closes = (text.match(/\)/g) || []).length;
  if (opens > closes) return `${text}${')'.repeat(opens - closes)}`;
  if (closes > opens) return text.replace(/^\)+|\)+$/g, '');
  return text;
};

const headerParts = (headerLines, separator) => headerLines
  .flatMap((line) => line.split(separator))
  .map((part) => clean(balanceParens(part.replace(/^[,|•·–—-]+|[,|•·–—-]+$/g, '').trim())))
  .filter(Boolean);

// Splits on commas/semicolons/pipes/bullets, but not inside parentheses:
// "Excel (PivotTables, VBA), Git" -> ["Excel (PivotTables, VBA)", "Git"]
const splitList = (text) => {
  const items = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth++;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /[,;|•·]/.test(char)) {
      items.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  items.push(current);
  return items;
};

// Same pattern appearing twice in an entry's header means a new entry began
const repeats = (pattern) => (text, current) => pattern.test(text) && current.header.some((line) => pattern.test(line));

const parseExperience = (lines) => splitEntries(lines, repeats(DATE_RANGE), true).map(({ header, body }) => {
  const headerLines = [...header];
  const dates = extractDates(headerLines);
  const location = extractLocation(headerLines);
  const parts = headerParts(headerLines, /\s+[|•·—–@]\s+|\s+-\s+|\s+at\s+|,\s+/);

  // Prefer a part that reads like a title and not like an employer, and vice versa
  let title = parts.find((part) => JOB_TITLE.test(part) && !COMPANY_HINT.test(part)) ||
    parts.find((part) => JOB_TITLE.test(part)) || null;
  let company = parts.find((part) => part !== title && COMPANY_HINT.test(part)) ||
    parts.find((part) => part !== title) || null;
  if (!title && parts.length) {
    // No known title word: whichever part isn't the employer, else the first part
    title = parts.find((part) => part !== company) || null;
    if (!title) {
      title = company;
      company = null;
    }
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
  // Anything else in the header, e.g. "Concentration in Information Technology"
  const extras = parts.filter((part) => part !== institution && part !== degreeText);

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
    details: [...extras, ...body.filter((line) => !GPA.test(line) || line.replace(GPA, '').trim().length > 3)].join('\n') || null
  };
}).filter((entry) => entry.institution || entry.degree);

// Returns a plain list of skill names. Accepts both "Languages: Python, Java"
// lines (the label is dropped) and plain comma/bullet lists; repeats are skipped.
const parseSkills = (lines) => {
  const skills = [];
  const seen = new Set();
  for (const rawLine of lines) {
    const line = rawLine.replace(BULLET, '');
    const labelled = line.match(/^([A-Za-z][A-Za-z &/]{1,30}):\s*(.+)$/);
    for (const item of splitList(labelled ? labelled[2] : line)) {
      const name = clean(item.replace(/^and\s+/i, '').replace(/[.]$/, ''));
      if (name.length > 1 && name.length <= 60 && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        skills.push(name);
      }
    }
  }
  return skills;
};

// Projects written without bullets as "Name: description" become a name line
// plus a bullet, so they split like bulleted ones (wrapped lines still join on)
const INLINE_PROJECT = /^([A-Z][^:]{1,60}):\s+(.+)$/;
const bulletInlineProjects = (lines) => (lines.some((line) => BULLET.test(line))
  ? lines
  : lines.flatMap((line) => {
    const match = line.match(INLINE_PROJECT);
    return match ? [match[1], `• ${match[2]}`] : [line];
  }));

// "Henna Scheduling System | Full-Stack Development" + bullets -> { name, subtitle, ... }
const parseProjects = (lines) => splitEntries(bulletInlineProjects(lines), undefined, true).map(({ header, body }) => {
  const headerLines = [...header];
  const dates = extractDates(headerLines);
  const [name = null, ...rest] = headerParts(headerLines, /\s+[|•·—–]\s+|\s+-\s+/);
  return {
    name,
    subtitle: rest.join(' | ') || null,
    start_date: dates.start_date,
    end_date: dates.end_date,
    description: body.join('\n') || null
  };
}).filter((project) => project.name);

// One item per line, bullets removed (used for certifications)
const parseList = (lines) => lines.map((line) => clean(line.replace(BULLET, ''))).filter(Boolean);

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
    phone: find(PHONE) || find(PHONE, allText),
    location: location ? location[1] : null,
    linkedin_url: find(LINKEDIN) || find(LINKEDIN, allText),
    github_url: find(GITHUB) || find(GITHUB, allText)
  };
};

// Returns { candidate, skills, education, experience, projects, certifications, sections, text }.
// `sections` keeps the raw text of every section, including ones not parsed
// into fields; `text` is the whole resume with symbol-font bullets turned into "•".
const parseResume = (rawText) => {
  const text = (rawText || '').split(/\r?\n/).map((line) => line.replace(PRIVATE_USE_BULLET, '• ')).join('\n');
  const { header, sections } = splitSections(text);
  const candidate = parseCandidate(header, text);
  candidate.summary = sections.summary ? clean(sections.summary.join(' ')) : null;

  return {
    candidate,
    skills: parseSkills(sections.skills || []),
    education: parseEducation(sections.education || []),
    experience: parseExperience(sections.experience || []),
    projects: parseProjects(sections.projects || []),
    certifications: parseList(sections.certifications || []),
    sections: Object.fromEntries(Object.entries(sections).map(([name, lines]) => [name, lines.join('\n')])),
    text
  };
};

module.exports = { parseResume };
