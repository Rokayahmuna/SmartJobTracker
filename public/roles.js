// Common job titles for the Desired Role autocomplete (window.JOB_ROLES).
// Roles that usually come in seniority levels are listed once and expanded.
(function () {
  const withLevels = (titles, levels) => titles.flatMap((title) => [title, ...levels.map((level) => `${level} ${title}`)]);

  // Software, data, and IT roles: Junior / Senior / Lead / Staff / Principal
  const TECH = [
    'Software Engineer', 'Software Developer', 'Frontend Developer', 'Frontend Engineer', 'Backend Developer',
    'Backend Engineer', 'Full Stack Developer', 'Full Stack Engineer', 'Web Developer', 'Mobile Developer',
    'iOS Developer', 'Android Developer', 'React Developer', 'React Native Developer', 'Java Developer',
    'Python Developer', 'JavaScript Developer', '.NET Developer', 'Node.js Developer', 'PHP Developer',
    'Ruby on Rails Developer', 'Go Developer', 'C++ Developer', 'Embedded Software Engineer', 'Firmware Engineer',
    'Game Developer', 'Unity Developer', 'DevOps Engineer', 'Site Reliability Engineer', 'Cloud Engineer',
    'Platform Engineer', 'Infrastructure Engineer', 'Systems Engineer', 'Network Engineer', 'Security Engineer',
    'Application Security Engineer', 'Data Engineer', 'Big Data Engineer', 'Data Scientist', 'Machine Learning Engineer',
    'AI Engineer', 'MLOps Engineer', 'Analytics Engineer', 'Database Engineer', 'Database Administrator',
    'QA Engineer', 'Test Automation Engineer', 'Software Development Engineer in Test', 'Solutions Architect',
    'Cloud Architect', 'Software Architect', 'Data Architect', 'Enterprise Architect', 'Salesforce Developer',
    'Blockchain Developer', 'Computer Vision Engineer', 'NLP Engineer', 'Research Scientist', 'Robotics Engineer',
    'Hardware Engineer', 'ETL Developer', 'BI Developer', 'UI Developer', 'Integration Engineer', 'Security Architect'
  ];

  // Business, design, and engineering roles: Junior / Senior
  const PROFESSIONAL = [
    // Design
    'UX Designer', 'UI Designer', 'UI/UX Designer', 'Product Designer', 'Graphic Designer', 'Visual Designer',
    'Interaction Designer', 'UX Researcher', 'UX Writer', 'Motion Designer', 'Web Designer', 'Brand Designer',
    'Industrial Designer', 'Interior Designer', 'Fashion Designer', 'Instructional Designer', 'Content Designer',
    // Product and project
    'Product Manager', 'Technical Product Manager', 'Product Owner', 'Program Manager', 'Project Manager',
    'Technical Program Manager', 'IT Project Manager', 'Scrum Master', 'Project Coordinator',
    // Analysts
    'Business Analyst', 'Data Analyst', 'Business Intelligence Analyst', 'Financial Analyst', 'Systems Analyst',
    'Operations Analyst', 'Marketing Analyst', 'Research Analyst', 'Credit Analyst', 'Risk Analyst', 'Pricing Analyst',
    'Supply Chain Analyst', 'Investment Analyst', 'Quantitative Analyst', 'Cybersecurity Analyst', 'Security Analyst',
    'SOC Analyst', 'Policy Analyst', 'Budget Analyst', 'Reporting Analyst', 'Product Analyst', 'Sales Analyst',
    'Compliance Analyst', 'Fraud Analyst', 'Actuarial Analyst', 'Healthcare Data Analyst', 'HR Analyst',
    // Finance
    'Accountant', 'Tax Accountant', 'Cost Accountant', 'Auditor', 'Internal Auditor', 'Financial Advisor',
    'Financial Planner', 'Underwriter', 'Loan Officer', 'Payroll Specialist', 'Accounts Payable Specialist',
    'Accounts Receivable Specialist', 'Treasury Analyst', 'FP&A Analyst', 'Investment Banking Analyst',
    // Marketing and communications
    'Marketing Manager', 'Marketing Specialist', 'Digital Marketing Specialist', 'Content Marketing Manager',
    'Product Marketing Manager', 'SEO Specialist', 'Social Media Manager', 'Social Media Specialist',
    'Email Marketing Specialist', 'Growth Marketing Manager', 'Brand Manager', 'Content Strategist', 'Content Writer',
    'Copywriter', 'Technical Writer', 'Communications Specialist', 'Public Relations Specialist',
    'Marketing Coordinator', 'Community Manager', 'Performance Marketing Manager', 'Marketing Operations Specialist',
    // Sales and customer
    'Sales Representative', 'Account Executive', 'Account Manager', 'Sales Engineer',
    'Business Development Representative', 'Sales Development Representative', 'Business Development Manager',
    'Customer Success Manager', 'Sales Manager', 'Inside Sales Representative', 'Key Account Manager',
    'Solutions Consultant', 'Customer Service Representative', 'Customer Support Specialist',
    'Technical Support Specialist', 'Technical Account Manager', 'Implementation Specialist',
    // People
    'HR Generalist', 'HR Specialist', 'Recruiter', 'Technical Recruiter', 'Talent Acquisition Specialist',
    'HR Business Partner', 'Compensation Analyst', 'Benefits Specialist', 'Training Specialist',
    'Learning and Development Specialist', 'HR Coordinator',
    // Operations and IT
    'Operations Manager', 'Operations Coordinator', 'Supply Chain Manager', 'Logistics Coordinator',
    'Logistics Manager', 'Procurement Specialist', 'Buyer', 'Purchasing Agent', 'Office Manager',
    'Executive Assistant', 'Administrative Assistant', 'IT Support Specialist', 'Help Desk Technician',
    'IT Specialist', 'Systems Administrator', 'Network Administrator', 'Linux Administrator',
    // Consulting and legal
    'Management Consultant', 'Strategy Consultant', 'IT Consultant', 'Business Consultant', 'SAP Consultant',
    'Paralegal', 'Legal Assistant', 'Attorney', 'Corporate Counsel', 'Compliance Officer', 'Contracts Manager',
    // Engineering (non-software)
    'Mechanical Engineer', 'Electrical Engineer', 'Civil Engineer', 'Chemical Engineer', 'Industrial Engineer',
    'Manufacturing Engineer', 'Process Engineer', 'Quality Engineer', 'Structural Engineer', 'Environmental Engineer',
    'Biomedical Engineer', 'Aerospace Engineer', 'Project Engineer', 'Design Engineer', 'Controls Engineer',
    'Automation Engineer', 'Reliability Engineer', 'Field Engineer', 'Petroleum Engineer', 'Materials Engineer',
    'Architect', 'Validation Engineer', 'Test Engineer', 'RF Engineer', 'Power Engineer'
  ];

  const DEPARTMENTS = [
    'Engineering', 'Product', 'Design', 'Data Science', 'Marketing', 'Sales', 'Operations', 'Finance',
    'Human Resources', 'IT', 'Customer Success', 'Business Development', 'Information Security', 'Analytics',
    'Supply Chain', 'Communications', 'Talent Acquisition', 'Nursing'
  ];
  const LEADERSHIP = [
    ...DEPARTMENTS.flatMap((dept) => [`Director of ${dept}`, `VP of ${dept}`, `Head of ${dept}`]),
    'Chief Executive Officer (CEO)', 'Chief Technology Officer (CTO)', 'Chief Financial Officer (CFO)',
    'Chief Operating Officer (COO)', 'Chief Marketing Officer (CMO)', 'Chief Information Officer (CIO)',
    'Chief Information Security Officer (CISO)', 'Chief Product Officer', 'Chief People Officer',
    'General Manager', 'Founder', 'Co-Founder', 'Engineering Manager', 'Senior Engineering Manager',
    'Data Science Manager', 'Design Manager', 'IT Manager', 'Finance Manager', 'HR Manager', 'Accounting Manager',
    'Controller', 'Customer Service Manager', 'Product Director', 'Creative Director', 'Art Director'
  ];

  const ENTRY_LEVEL = [
    'Software Engineering Intern', 'Data Science Intern', 'Data Analyst Intern', 'Product Management Intern',
    'UX Design Intern', 'Marketing Intern', 'Finance Intern', 'Accounting Intern', 'Human Resources Intern',
    'Business Analyst Intern', 'Mechanical Engineering Intern', 'Electrical Engineering Intern',
    'Civil Engineering Intern', 'Research Intern', 'Graphic Design Intern', 'Sales Intern', 'Operations Intern',
    'Cybersecurity Intern', 'IT Intern', 'Legal Intern', 'Machine Learning Intern', 'Supply Chain Intern',
    'Communications Intern', 'New Grad Software Engineer', 'Entry Level Software Engineer', 'Graduate Trainee',
    'Management Trainee', 'Apprentice'
  ];

  // Roles that rarely use Junior/Senior prefixes
  const OTHER = [
    // Healthcare
    'Registered Nurse', 'Licensed Practical Nurse', 'Nurse Practitioner', 'Certified Nursing Assistant',
    'Medical Assistant', 'Physician', 'Physician Assistant', 'Pharmacist', 'Pharmacy Technician',
    'Physical Therapist', 'Physical Therapist Assistant', 'Occupational Therapist', 'Speech Language Pathologist',
    'Respiratory Therapist', 'Radiologic Technologist', 'Medical Laboratory Technician', 'Phlebotomist',
    'Dental Hygienist', 'Dental Assistant', 'Dentist', 'Veterinarian', 'Veterinary Technician', 'Paramedic', 'EMT',
    'Home Health Aide', 'Caregiver', 'Medical Coder', 'Medical Billing Specialist', 'Health Information Technician',
    'Clinical Research Coordinator', 'Clinical Research Associate', 'Patient Care Technician', 'Surgical Technologist',
    'Psychologist', 'Therapist', 'Mental Health Counselor', 'Licensed Clinical Social Worker', 'Social Worker',
    'Case Manager', 'Dietitian', 'Nutritionist', 'Optometrist', 'Chiropractor', 'Massage Therapist',
    'Athletic Trainer', 'Healthcare Administrator', 'Medical Receptionist', 'Nurse Manager', 'Charge Nurse',
    'Travel Nurse', 'ICU Nurse', 'ER Nurse', 'Clinical Nurse Specialist', 'Sonographer', 'MRI Technologist',
    'Behavior Technician', 'Board Certified Behavior Analyst', 'Substance Abuse Counselor',
    // Education and research
    'Teacher', 'Elementary School Teacher', 'Middle School Teacher', 'High School Teacher',
    'Special Education Teacher', 'Substitute Teacher', 'Preschool Teacher', 'Teaching Assistant', 'Tutor',
    'Professor', 'Assistant Professor', 'Adjunct Professor', 'Lecturer', 'School Counselor', 'School Principal',
    'Librarian', 'Academic Advisor', 'Admissions Counselor', 'Curriculum Developer', 'ESL Teacher', 'Math Teacher',
    'Science Teacher', 'English Teacher', 'Childcare Worker', 'Daycare Teacher', 'Research Assistant',
    'Graduate Assistant', 'Postdoctoral Researcher', 'Lab Technician', 'Lab Assistant',
    // Science
    'Economist', 'Statistician', 'Mathematician', 'Biologist', 'Chemist', 'Physicist', 'Environmental Scientist',
    'Geologist', 'Microbiologist', 'Biostatistician', 'Epidemiologist', 'Public Health Specialist', 'Urban Planner',
    // Retail, food, and hospitality
    'Cashier', 'Retail Sales Associate', 'Store Manager', 'Assistant Store Manager', 'Shift Supervisor', 'Stocker',
    'Merchandiser', 'Visual Merchandiser', 'Barista', 'Server', 'Bartender', 'Host', 'Line Cook', 'Prep Cook',
    'Chef', 'Sous Chef', 'Executive Chef', 'Pastry Chef', 'Dishwasher', 'Restaurant Manager', 'Food Service Worker',
    'Hotel Front Desk Agent', 'Hotel Manager', 'Housekeeper', 'Concierge', 'Event Planner', 'Event Coordinator',
    'Travel Agent', 'Flight Attendant', 'Pilot', 'Tour Guide',
    // Transportation and warehouse
    'Delivery Driver', 'Truck Driver', 'CDL Driver', 'Bus Driver', 'Forklift Operator', 'Warehouse Associate',
    'Warehouse Manager', 'Package Handler', 'Material Handler', 'Order Picker', 'Shipping and Receiving Clerk',
    'Dispatcher', 'Courier', 'Inventory Specialist', 'Fleet Manager',
    // Skilled trades and manufacturing
    'Electrician', 'Plumber', 'HVAC Technician', 'Carpenter', 'Welder', 'Mechanic', 'Automotive Technician',
    'Diesel Mechanic', 'Construction Worker', 'Construction Manager', 'Site Supervisor', 'Foreman', 'Painter',
    'Roofer', 'Mason', 'Heavy Equipment Operator', 'Machinist', 'CNC Operator', 'CNC Programmer',
    'Maintenance Technician', 'Facilities Manager', 'Janitor', 'Custodian', 'Landscaper', 'Groundskeeper',
    'Pest Control Technician', 'Solar Installer', 'Wind Turbine Technician', 'Elevator Mechanic', 'Locksmith',
    'Assembler', 'Production Worker', 'Machine Operator', 'Quality Inspector', 'Quality Control Technician',
    'Production Supervisor', 'Plant Manager', 'Estimator', 'Surveyor', 'Drafter', 'CAD Designer',
    'Electrical Technician', 'Engineering Technician', 'Field Service Technician', 'Lineman',
    'Appliance Repair Technician', 'Aircraft Mechanic',
    // Public service and security
    'Police Officer', 'Firefighter', 'Security Guard', 'Security Officer', 'Correctional Officer', 'Detective',
    'Probation Officer', 'Legislative Assistant', 'Court Reporter', 'Program Coordinator', 'Volunteer Coordinator',
    'Grant Writer', 'Development Officer', 'Nonprofit Program Manager',
    // Real estate, banking, and insurance
    'Real Estate Agent', 'Real Estate Broker', 'Property Manager', 'Leasing Consultant', 'Mortgage Loan Officer',
    'Insurance Agent', 'Claims Adjuster', 'Bank Teller', 'Personal Banker', 'Branch Manager',
    // Office
    'Receptionist', 'Front Desk Coordinator', 'Data Entry Clerk', 'File Clerk', 'Mail Clerk', 'Virtual Assistant',
    'Office Assistant', 'Bookkeeper',
    // Media and creative
    'Translator', 'Interpreter', 'Sign Language Interpreter', 'Journalist', 'Reporter', 'Editor', 'Photographer',
    'Videographer', 'Video Editor', 'Animator', '3D Artist', 'Illustrator', 'Musician', 'Producer',
    'Podcast Producer', 'Sound Engineer',
    // Personal services and fitness
    'Personal Trainer', 'Fitness Instructor', 'Yoga Instructor', 'Coach', 'Hair Stylist', 'Cosmetologist',
    'Barber', 'Esthetician', 'Nail Technician', 'Nanny', 'Pet Groomer', 'Dog Walker', 'Funeral Director'
  ];

  window.JOB_ROLES = [...new Set([
    ...withLevels(TECH, ['Junior', 'Senior', 'Lead', 'Staff', 'Principal']),
    ...withLevels(PROFESSIONAL, ['Junior', 'Senior']),
    ...LEADERSHIP,
    ...ENTRY_LEVEL,
    ...OTHER
  ])];
})();
