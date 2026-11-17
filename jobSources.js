// Where the jobs come from. Each source returns postings in one common shape:
//   { id, title, company, locations: [string | {text, country}], workplace,
//     department, type, level, url, published_at, text | loadText() }
// `text` is the plain-text description; `loadText()` fetches it later, for
// boards whose job list doesn't include descriptions (only done for the jobs
// that are actually kept).
//
// No API keys needed for the company career boards below (Greenhouse, Lever,
// Ashby, SmartRecruiters), which publish public JSON. Two more sources switch
// on when you set their keys, and add breadth in fields these boards lack
// (nursing, trades, retail, teaching, government):
//   USAJOBS_API_KEY + USAJOBS_EMAIL   https://developer.usajobs.gov/APIRequest
//   ADZUNA_APP_ID + ADZUNA_APP_KEY    https://developer.adzuna.com/

const UA = 'SmartJobTracker/1.0';
const RETRIES = 3;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Employers whose boards hold a lot of US jobs across many fields. A board that
// is renamed or removed is skipped, so stale names are harmless.
const BOARDS = {
  greenhouse: [
    'databricks', 'stripe', 'anthropic', 'lucidmotors', 'cloudflare', 'mongodb', 'elastic', 'datadog',
    'hearst', 'waymo', 'okta', 'onemedical', 'verkada', 'toast', 'samsara', 'brex', 'roblox', 'coinbase',
    'gitlab', 'natera', 'affirm', 'airbnb', 'riotgames', 'fivetran', 'block', 'oscar', 'scaleai',
    'pinterest', 'robinhood', 'reddit', 'lyft', 'figma', 'epicgames', 'asana', 'mozilla', 'twilio',
    'thetradedesk', 'instacart', 'carta', 'gusto', 'sweetgreen', 'chime', 'zocdoc', 'duolingo', 'sofi',
    'pagerduty', 'dropbox', 'newrelic', 'coursera', 'peloton', 'axios', 'discord', 'flatironhealth',
    'nextdoor', 'glossier', 'talkspace', 'squarespace', 'butterflynetwork', 'stitchfix', 'doordashusa',
    'hellofresh', 'oura', 'cloverhealth', 'chargepoint', 'omadahealth', 'hyliion', 'zwift', 'wikimedia'
  ],
  lever: ['gopuff', 'palantir', 'zoox', 'spotify', 'aledade', 'rover', 'wealthfront', 'outreach', 'jumpcloud', 'greenlight'],
  ashby: [
    'openai', 'harvey', 'snowflake', 'sierra', 'ramp', 'notion', 'perplexity', 'cohere', 'elevenlabs',
    'decagon', 'cursor', 'supabase', 'modal', 'watershed', 'linear', 'replit', 'posthog'
  ],
  // Huge employers; only a sample of each is pulled
  smartrecruiters: ['Dominos', 'Aramark', 'Sodexo', 'AbbVie', 'BoschGroup', 'Equinox', 'ServiceNow', 'Experian']
};

const SMARTRECRUITERS_PER_COMPANY = 300;

const getJson = async (url, headers = {}) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } });
      if (res.ok) return await res.json();
      if (res.status < 500 && res.status !== 429) throw new Error(`HTTP ${res.status}`);
      if (attempt >= RETRIES) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (attempt >= RETRIES || /^HTTP 4/.test(err.message)) throw err;
    }
    await sleep(800 * attempt);
  }
};

// ---------- text cleanup ----------

const decodeEntities = (text) => text
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&rsquo;|&lsquo;|&apos;/g, "'")
  .replace(/&rdquo;|&ldquo;/g, '"')
  .replace(/&mdash;|&ndash;/g, '-')
  .replace(/&bull;/g, '•')
  .replace(/&#(\d+);/g, (match, code) => String.fromCharCode(Number(code)));

// HTML -> plain text, keeping list items and paragraphs on their own lines.
// Greenhouse sends its HTML entity-escaped (&lt;p&gt;), so that is undone first.
const htmlToText = (html) => {
  let source = String(html || '');
  if (/&lt;\/?\w+/.test(source)) source = decodeEntities(source);
  return decodeEntities(source
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<(br|\/p|\/div|\/h\d|\/ul|\/ol|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
};

// ---------- company career boards ----------

const greenhouse = async (slug) => {
  const data = await getJson(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
  return (data.jobs || []).map((job) => {
    const places = [job.location && job.location.name, ...(job.offices || []).map((o) => o.name)].filter(Boolean);
    return {
      id: `gh-${slug}-${job.id}`,
      title: job.title,
      company: job.company_name || slug,
      locations: [...new Set(places)],
      department: (job.departments || []).map((d) => d.name).join(', '),
      url: job.absolute_url,
      published_at: job.first_published || job.updated_at,
      text: htmlToText(job.content)
    };
  });
};

const lever = async (slug) => {
  const data = await getJson(`https://api.lever.co/v0/postings/${slug}?mode=json`);
  return (Array.isArray(data) ? data : []).map((job) => {
    const categories = job.categories || {};
    const places = categories.allLocations && categories.allLocations.length ? categories.allLocations : [categories.location];
    const lists = (job.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join('\n');
    return {
      id: `lv-${slug}-${job.id}`,
      title: job.text,
      company: slug.charAt(0).toUpperCase() + slug.slice(1),
      // The posting's country applies to its main location only
      locations: places.filter(Boolean).map((text, i) => ({ text, country: i === 0 ? countryName(job.country) : '' })),
      workplace: { remote: 'Remote', hybrid: 'Hybrid', 'on-site': 'On-site' }[job.workplaceType] || '',
      department: [categories.department, categories.team].filter(Boolean).join(', '),
      type: categories.commitment,
      url: job.hostedUrl,
      published_at: job.createdAt ? new Date(job.createdAt).toISOString() : '',
      text: [job.descriptionPlain || htmlToText(job.description), lists, job.additionalPlain].filter(Boolean).join('\n\n')
    };
  });
};

const countryName = (code) => ({ US: 'United States' }[String(code || '').toUpperCase()] || code || '');

const ashby = async (slug) => {
  const data = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
  return (data.jobs || []).filter((job) => job.isListed !== false).map((job) => {
    const primary = job.address && job.address.postalAddress;
    const locations = [{ text: job.location, country: primary && primary.addressCountry }];
    for (const second of job.secondaryLocations || []) {
      const address = second.address && second.address.postalAddress;
      locations.push({ text: second.location, country: address && address.addressCountry });
    }
    return {
      id: `ab-${slug}-${job.id}`,
      title: (job.title || '').trim(),
      company: slug.charAt(0).toUpperCase() + slug.slice(1),
      locations: locations.filter((l) => l.text),
      workplace: { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' }[String(job.workplaceType || '').toLowerCase()] || (job.isRemote ? 'Remote' : ''),
      department: [job.department, job.team].filter(Boolean).join(', '),
      type: job.employmentType,
      url: job.jobUrl,
      published_at: job.publishedAt,
      text: job.descriptionPlain || htmlToText(job.descriptionHtml)
    };
  });
};

// SmartRecruiters lists tens of thousands of postings for some employers, so a
// few pages spread across the whole list are taken, US only
const smartrecruiters = async (company) => {
  const base = `https://api.smartrecruiters.com/v1/companies/${company}/postings`;
  const first = await getJson(`${base}?limit=100&country=us`);
  const total = first.totalFound || 0;
  const pages = Math.min(Math.ceil(SMARTRECRUITERS_PER_COMPANY / 100), Math.ceil(total / 100));
  const results = [...(first.content || [])];
  for (let i = 1; i < pages; i++) {
    // Evenly spaced offsets, so the sample isn't just the newest postings
    const offset = Math.floor((total - 100) * (i / (pages - 1 || 1)));
    try {
      const page = await getJson(`${base}?limit=100&country=us&offset=${Math.max(0, offset)}`);
      results.push(...(page.content || []));
    } catch (err) {
      break;
    }
  }
  return results.map((job) => {
    const place = job.location || {};
    return {
      id: `sr-${company}-${job.id}`,
      title: (job.name || '').trim(),
      company: (job.company && job.company.name) || company,
      locations: [{ text: place.fullLocation || [place.city, place.region].filter(Boolean).join(', '), country: place.country }],
      workplace: place.remote ? 'Remote' : place.hybrid ? 'Hybrid' : '',
      department: [job.function && job.function.label, job.industry && job.industry.label].filter(Boolean).join(', '),
      type: job.typeOfEmployment && job.typeOfEmployment.label,
      level: job.experienceLevel && job.experienceLevel.id !== 'not_applicable' ? job.experienceLevel.label : '',
      url: `https://jobs.smartrecruiters.com/${company}/${job.id}`,
      published_at: job.releasedDate,
      loadText: async () => {
        const detail = await getJson(`${base}/${job.id}`);
        const sections = (detail.jobAd && detail.jobAd.sections) || {};
        return ['jobDescription', 'qualifications', 'additionalInformation']
          .map((key) => htmlToText(sections[key] && sections[key].text)).filter(Boolean).join('\n\n');
      }
    };
  });
};

// ---------- optional keyed sources ----------

// All federal jobs: nurses, rangers, engineers, accountants, everything
const usajobs = async () => {
  const key = process.env.USAJOBS_API_KEY;
  const email = process.env.USAJOBS_EMAIL;
  if (!key || !email) return null;
  const headers = { Host: 'data.usajobs.gov', 'User-Agent': email, 'Authorization-Key': key };
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const data = await getJson(`https://data.usajobs.gov/api/search?ResultsPerPage=250&Page=${page}&WhoMayApply=public&SortField=opendate&SortDirection=desc`, headers);
    const items = (data.SearchResult && data.SearchResult.SearchResultItems) || [];
    for (const item of items) {
      const job = item.MatchedObjectDescriptor || {};
      const details = (job.UserArea && job.UserArea.Details) || {};
      out.push({
        id: `usa-${item.MatchedObjectId}`,
        title: job.PositionTitle,
        company: job.OrganizationName || job.DepartmentName,
        locations: (job.PositionLocation || []).map((l) => ({ text: l.LocationName, country: l.CountryCode })),
        department: (job.JobCategory || []).map((c) => c.Name).join(', '),
        type: (job.PositionSchedule || []).map((s) => s.Name).join(', '),
        url: job.PositionURI,
        published_at: job.PublicationStartDate,
        text: [details.JobSummary, job.QualificationSummary].filter(Boolean).join('\n\n')
      });
    }
    if (items.length < 250) break;
  }
  return out;
};

// Adzuna covers every field; one query per category so the mix stays broad
const ADZUNA_CATEGORIES = [
  'healthcare-nursing-jobs', 'teaching-jobs', 'trade-construction-jobs', 'retail-jobs',
  'hospitality-catering-jobs', 'accounting-finance-jobs', 'legal-jobs', 'sales-jobs',
  'customer-services-jobs', 'logistics-warehouse-jobs', 'manufacturing-jobs', 'admin-jobs',
  'hr-jobs', 'pr-advertising-marketing-jobs', 'engineering-jobs', 'it-jobs', 'social-work-jobs',
  'scientific-qa-jobs', 'creative-design-jobs', 'energy-oil-gas-jobs', 'property-jobs'
];

const adzuna = async () => {
  const id = process.env.ADZUNA_APP_ID;
  const key = process.env.ADZUNA_APP_KEY;
  if (!id || !key) return null;
  const out = [];
  for (const category of ADZUNA_CATEGORIES) {
    try {
      const data = await getJson(`https://api.adzuna.com/v1/api/jobs/us/search/1?${new URLSearchParams({
        app_id: id, app_key: key, results_per_page: '30', category, 'content-type': 'application/json'
      })}`);
      for (const job of data.results || []) {
        out.push({
          id: `az-${job.id}`,
          title: htmlToText(job.title),
          company: (job.company && job.company.display_name) || '',
          locations: [{ text: [job.location && job.location.display_name].filter(Boolean).join(''), country: 'United States' }],
          department: job.category && job.category.label,
          type: [job.contract_time, job.contract_type].filter(Boolean).join(' ').replace(/_/g, ' '),
          url: job.redirect_url,
          published_at: job.created,
          text: htmlToText(job.description)
        });
      }
    } catch (err) {
      // One category failing shouldn't lose the rest
    }
  }
  return out;
};

// ---------- the list of sources to run ----------

const sourceList = () => [
  ...BOARDS.greenhouse.map((slug) => ({ name: `Greenhouse/${slug}`, load: () => greenhouse(slug) })),
  ...BOARDS.lever.map((slug) => ({ name: `Lever/${slug}`, load: () => lever(slug) })),
  ...BOARDS.ashby.map((slug) => ({ name: `Ashby/${slug}`, load: () => ashby(slug) })),
  ...BOARDS.smartrecruiters.map((slug) => ({ name: `SmartRecruiters/${slug}`, load: () => smartrecruiters(slug) })),
  { name: 'USAJobs', load: usajobs, optional: true },
  { name: 'Adzuna', load: adzuna, optional: true }
];

module.exports = { sourceList, htmlToText, decodeEntities };
