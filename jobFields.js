// Sorts a job into a broad field (Healthcare, Finance, Software & IT, ...) from
// its title, falling back to the department/function the board gives. Fields
// let people filter across every kind of work, and let the job fetch keep a
// balanced mix instead of whatever one board has the most of.

// Order matters: the first rule whose pattern matches the title wins, so the
// specific ones (nurse, attorney) come before the broad ones (engineer, manager)
const TITLE_RULES = [
  ['Healthcare', /\b(nurse|nursing|rn|lpn|cna|physician|doctor|md|nurse practitioner|clinician|therapist|physical therapy|occupational therapy|pharmacist|pharmacy|dental|dentist|hygienist|medical assistant|phlebotom\w*|patient|caregiver|care coordinator|paramedic|emt|radiolog\w*|sonograph\w*|surgical|surgeon|psychiatr\w*|psycholog\w*|counselor|case manager|behavioral health|home health|medical|clinical (?!data|research)|health ?care|dietitian|nutritionist)\b/i],
  ['Legal & Compliance', /\b(attorney|counsel|lawyer|paralegal|legal|litigation|compliance|regulatory|privacy|contracts? (manager|specialist|administrator)|ethics)\b/i],
  ['Education & Training', /\b(teacher|instructor|professor|lecturer|tutor|curriculum|educator|school principal|faculty|academic|school|admissions|enrollment|trainer|training|learning (and|&) development|instructional)\b/i],
  ['Data & AI', /\b(data (scientist|engineer|analyst|science|platform|architect)|machine learning|ml engineer|mlops|deep learning|ai (engineer|researcher|scientist)|applied scientist|business intelligence|bi (analyst|developer|engineer)|analytics|statistician|llm|nlp|computer vision)\b/i],
  ['Science & Research', /\b(scientist|researcher|research (associate|assistant|fellow)|biolog\w*|chemist|chemistry|laborator\w*|lab (technician|assistant|manager)|clinical research|r&d|pharmacolog\w*|genomic\w*|bioinformatic\w*|toxicolog\w*|microbiolog\w*|biostatistic\w*)\b/i],
  ['Software & IT', /\b(software|developer|programmer|full[ -]?stack|front[ -]?end|back[ -]?end|devops|sre|site reliability|platform engineer|infrastructure|cloud|cyber\w*|security (engineer|analyst)|information security|network (engineer|administrator)|systems? (administrator|engineer|analyst)|sysadmin|it (support|specialist|manager|analyst|technician)|help ?desk|desktop support|technical support engineer|solutions? (engineer|architect)|forward deployed engineer|sales engineer|qa|sdet|test engineer|quality assurance engineer|ios|android|mobile engineer|web (developer|engineer)|firmware|embedded|database administrator|dba|salesforce|sap|erp|engineering manager|staff engineer|principal engineer|member of technical staff|architect)\b/i],
  ['Finance & Accounting', /\b(accountant|accounting|accounts (payable|receivable)|finance|financial|fp&a|auditor|audit|tax|treasury|payroll|underwriter|underwriting|actuar\w*|investment|investor|banker|banking|controller|billing|collections|credit|loan|mortgage|wealth|portfolio|trader|trading|insurance|claims|bookkeeper|procurement analyst|revenue accountant)\b/i],
  ['Sales & Business Development', /\b(sales|account executive|business development|bdr|sdr|account manager|territory|inside sales|outside sales|sales rep\w*|relationship manager|partnerships?|channel manager|client partner|enterprise account|merchant)\b/i],
  ['Marketing & Communications', /\b(marketing|brand|content (writer|strategist|manager|marketer|creator)|seo|sem|social media|communications|public relations|pr (manager|specialist)|copywriter|growth|campaign|events?|community manager|influencer|editor|journalist|writer|producer|publicist)\b/i],
  ['Design & Creative', /\b(designer|design|ux|ui|creative|art director|illustrat\w*|animator|animation|video|photograph\w*|motion|graphic|visual|brand designer|architect(ure)? (designer|intern)|interior)\b/i],
  ['Product & Project Management', /\b(product (manager|owner|lead|operations|analyst|marketing)|program manager|project manager|scrum master|technical program|delivery manager|pmo|portfolio manager|chief of staff)\b/i],
  ['HR & Recruiting', /\b(recruit\w*|talent|human resources|hr|people (operations|partner|ops|business partner|team)|compensation|benefits|payroll specialist|employee (experience|relations)|workforce|sourcer|onboarding)\b/i],
  ['Customer Support', /\b(customer (support|service|success|care|experience)|support (specialist|agent|representative|associate)|care (specialist|team)|client (services|support)|call cent(er|re)|contact cent(er|re)|concierge|member services|guest services|technical support|service desk|account support)\b/i],
  ['Restaurant, Retail & Hospitality', /\b(cook|chef|kitchen|barista|server|cashier|crew (member|trainer)|team member|store (manager|associate|leader)|assistant manager|general manager|shift (lead|leader|manager|supervisor)|retail|delivery (driver|expert)|dishwasher|host|hostess|bartender|food (service|prep)|restaurant|merchandis\w*|stylist|sales associate|front desk|housekeep\w*|hotel|lodging|concierge|dining|catering|porter|pizza|server assistant|guest|lifeguard|fitness|personal trainer|instructor aide|salon|barber|groomer|cleaner|janitor|custodian)\b/i],
  ['Skilled Trades & Manufacturing', /\b(technician|mechanic|electrician|plumber|welder|machinist|assembler|assembly|maintenance|operator|installer|installation|hvac|carpenter|production (associate|worker|supervisor|lead)|manufacturing (associate|technician|operator)|fabricat\w*|millwright|painter|roofer|lineman|CNC|forklift|tradesperson|apprentice|inspector|field service|equipment)\b/i],
  ['Engineering (Non-Software)', /\b(mechanical|electrical|civil|structural|chemical|industrial|manufacturing|process|hardware|aerospace|mechatronic\w*|reliability|propulsion|thermal|rf|optical|materials?|systems engineer|test engineer|validation|quality engineer|manufacturing engineer|engineer)\b/i],
  ['Operations & Logistics', /\b(operations|logistics|supply chain|warehouse|driver|dispatcher?|fulfillment|procurement|inventory|shipping|receiving|transportation|facilities|buyer|planner|fleet|courier|delivery|freight|distribution|stocker|picker|packer|material handler|loader|route|sourcing|vendor|real estate|property|leasing|safety|ehs)\b/i],
  ['Admin & Executive', /\b(administrative|admin|assistant|receptionist|office (manager|coordinator|administrator)|executive|director|chief|vp|vice president|president|head of|coordinator|secretary|clerk|specialist|associate|analyst|manager|lead|supervisor|officer)\b/i]
];

// What the board's own department / function label says, when the title doesn't
const DEPARTMENT_RULES = [
  ['Software & IT', /\b(engineering|software|technology|it|infrastructure|security|devops|platform|technical)\b/i],
  ['Data & AI', /\b(data|analytics|ai|machine learning|research)\b/i],
  ['Sales & Business Development', /\b(sales|business development|partnerships|revenue|account)\b/i],
  ['Marketing & Communications', /\b(marketing|communications|brand|growth|content|pr)\b/i],
  ['Design & Creative', /\b(design|creative|art)\b/i],
  ['Product & Project Management', /\b(product|program|project)\b/i],
  ['Finance & Accounting', /\b(finance|accounting|treasury|tax|audit)\b/i],
  ['Legal & Compliance', /\b(legal|compliance|policy|trust)\b/i],
  ['HR & Recruiting', /\b(people|human resources|hr|talent|recruiting)\b/i],
  ['Customer Support', /\b(customer|support|success|service|experience)\b/i],
  ['Operations & Logistics', /\b(operations|logistics|supply|facilities|workplace|real estate)\b/i],
  ['Healthcare', /\b(clinical|medical|health|care|patient)\b/i],
  ['Education & Training', /\b(education|learning|training|school)\b/i],
  ['Science & Research', /\b(science|laboratory|r&d)\b/i],
  ['Restaurant, Retail & Hospitality', /\b(retail|restaurant|store|hospitality|food|stores)\b/i],
  ['Skilled Trades & Manufacturing', /\b(manufacturing|production|maintenance|trades)\b/i],
  ['Admin & Executive', /\b(admin|executive|general)\b/i]
];

const FIELDS = [...new Set([...TITLE_RULES.map(([f]) => f), 'Other'])];

const classifyField = ({ title = '', department = '' } = {}) => {
  for (const [field, pattern] of TITLE_RULES) {
    // The catch-all admin rule is too loose to beat a clear department
    if (field === 'Admin & Executive') break;
    if (pattern.test(title)) return field;
  }
  for (const [field, pattern] of DEPARTMENT_RULES) {
    if (department && pattern.test(department)) return field;
  }
  const admin = TITLE_RULES.find(([field]) => field === 'Admin & Executive');
  return admin[1].test(title) ? 'Admin & Executive' : 'Other';
};

module.exports = { FIELDS, classifyField };
