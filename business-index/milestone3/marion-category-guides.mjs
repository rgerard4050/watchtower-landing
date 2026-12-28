import {faq} from './marion-seo.mjs';
// Marion County Hiring & Verification Guide cards for the top high-intent category pages.
// Plain-English resident guidance only. No statistics, rankings, or claims about any listed business.
// Fairness rule: trades that do not need a Florida DBPR construction license (fence, landscaping,
// equine boarding/training/transport) are never described as unverified or less legitimate.

const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const dbprLookup = 'https://www.myfloridalicense.com/wl11.asp';
const barLookup = 'https://www.floridabar.org/directories/find-mbr/';
const link = (href, label) => '<a href="' + href + '" rel="noopener">' + label + '</a>';
const dbpr = link(dbprLookup, 'MyFloridaLicense.com');
const bar = link(barLookup, 'The Florida Bar directory');

const contractorGuide = {
  title: 'Contractors in Ocala and Marion County, FL',
  description: 'Find contractors in Ocala and across Marion County, Florida. Browse local businesses by city and check contact details to request a project estimate.',
  heading: 'Hiring a contractor in Marion County',
  body: 'Florida licenses general, building, residential, and several specialty contractors through the Department of Business and Professional Regulation (DBPR). Before you sign, ask which license covers your job and check that license yourself. A directory listing is contact information, not proof that a business holds a current state license.',
  checks: [
    'Ask for the Florida DBPR license number and look it up on ' + dbpr + '. Confirm it is current and matches the business name.',
    'Ask who will pull the building permit, and confirm that with Marion County Building Safety or the City of Ocala before work starts.',
    'Get a written scope, price, and proof of liability insurance before you pay a deposit.'
  ]
};

const legalGuide = {
  title: 'Attorneys and Legal Services in Ocala and Marion County, FL',
  description: 'Find Ocala law firms, attorneys and legal services across Marion County, Florida. Browse office locations and available phone numbers before you call.',
  heading: 'Choosing a lawyer in Marion County',
  body: 'In Florida, only a licensed member of The Florida Bar can give legal advice. Before you hire a lawyer in Ocala or elsewhere in Marion County, look up that lawyer\'s Bar standing yourself, and ask whether the lawyer handles your type of matter.',
  checks: [
    'Search the lawyer by name in ' + bar + ' and confirm the lawyer is eligible to practice in Florida.',
    'Ask whether the lawyer handles your type of case, and get the fee arrangement in writing.',
    'If a legal service cannot name the Florida-licensed lawyer responsible for the advice, ask why before you share documents or pay.'
  ]
};

export const categoryGuides = new Map([
  ['industries/contractor', contractorGuide],
  ['industries/building-or-construction-service', {
    title: 'Building and Construction Services in Ocala and Marion County, FL',
    description: 'Find building and construction businesses in Ocala and Marion County, Florida. Check which license covers your project before you hire.',
    heading: 'Hiring a building or construction business',
    body: 'Businesses in this category may build, remodel, or repair. When the work is regulated construction, Florida licenses general, building, and residential contractors through DBPR. Ask which license covers your job, and check it before you sign.',
    checks: [
      'Ask for the Florida DBPR license number when the work requires one, and look it up on ' + dbpr + '.',
      'Ask whether the job needs a permit from Marion County Building Safety or the City of Ocala, and who will obtain it.',
      'Get a written scope, price, and proof of liability insurance before you pay a deposit.'
    ]
  }],
  ['industries/roofing', {
    title: 'Roofing Contractors in Ocala and Marion County, FL',
    description: 'Find roofing contractors in Ocala and Marion County, Florida. Check the Florida DBPR roofing license and ask about permits before you hire.',
    heading: 'Hiring a roofer in Marion County',
    body: 'Roofing is a state-licensed trade in Florida. Before you hire a roofer in Ocala or Marion County, ask for the DBPR roofing contractor license number and check it yourself. A yard sign or a directory listing is not a substitute for that lookup.',
    checks: [
      'Look up the roofing license on ' + dbpr + ' and confirm it is current and matches the business or its qualifying contractor.',
      'Ask whether the job needs a permit from Marion County Building Safety or the City of Ocala, and who will obtain it.',
      'Ask for proof of liability insurance and a written estimate that names the materials and any warranty.'
    ]
  }],
  ['industries/hvac-service', {
    title: 'HVAC and Air Conditioning in Ocala and Marion County, FL',
    description: 'Find HVAC and air conditioning businesses in Ocala and Marion County, Florida. Check the Florida DBPR mechanical or air conditioning license before you hire.',
    heading: 'Hiring an HVAC company in Marion County',
    body: 'Central heating and air-conditioning work in Florida is performed by state-licensed mechanical or air-conditioning contractors. Before you hire an HVAC company in Ocala or Marion County, ask for the license number and check its status.',
    checks: [
      'Look up the DBPR license on ' + dbpr + ' and confirm it is current and matches the business.',
      'Ask whether the installation or replacement needs a permit, and who will schedule any required inspection.',
      'Get the equipment, warranty, price, and proof of liability insurance in writing.'
    ]
  }],
  ['industries/plumbing', {
    title: 'Plumbers in Ocala and Marion County, FL',
    description: 'Find plumbers in Ocala and Marion County, Florida. Check the Florida DBPR plumbing contractor license and ask about permits before you hire.',
    heading: 'Hiring a plumber in Marion County',
    body: 'Plumbing contractors in Florida are licensed by DBPR. Before you hire a plumber in Ocala or Marion County, ask for the license number and verify it, especially for work inside the home or work that opens walls or slabs.',
    checks: [
      'Look up the plumbing contractor license on ' + dbpr + ' and confirm it is current and matches the business.',
      'Ask whether the job needs a permit from Marion County Building Safety or the City of Ocala.',
      'Ask for proof of liability insurance and a written price before work begins.'
    ]
  }],
  ['industries/electrician', {
    title: 'Electricians in Ocala and Marion County, FL',
    description: 'Find electricians in Ocala and Marion County, Florida. Check the Florida electrical contractor license and ask about permits before you hire.',
    heading: 'Hiring an electrician in Marion County',
    body: 'Electrical contractors in Florida are licensed through DBPR\'s Electrical Contractors\' Licensing Board. Before you hire an electrician in Ocala or Marion County, ask for the license number and check it yourself.',
    checks: [
      'Look up the electrical contractor license on ' + dbpr + ' and confirm it is current and matches the business.',
      'Ask whether the work needs a permit and an inspection from Marion County Building Safety or the City of Ocala.',
      'Ask for proof of liability insurance and a written scope before work starts.'
    ]
  }],
  ['industries/fence-and-gate-sales-service', {
    title: 'Fence and Gate Companies in Ocala and Marion County, FL',
    description: 'Find fence and gate companies in Ocala and Marion County, Florida. Ask about local permits and proof of liability insurance before you hire.',
    heading: 'Hiring a fence or gate company',
    body: 'Fence companies are not required to hold a Florida DBPR construction license. A missing state contractor license is not a warning sign for this trade. For fence and gate work in Marion County, the useful checks are the local permit, if one is required, and proof of liability insurance.',
    checks: [
      'Ask whether the fence or gate needs a permit from Marion County Building Safety or the City of Ocala, and who will apply for it.',
      'Ask for proof of liability insurance before installation.',
      'Confirm the property line, fence height, and any HOA rules in writing before the crew starts.'
    ]
  }],
  ['industries/legal-service', legalGuide],
  ['industries/attorney-or-law-firm', legalGuide],
  ['industries/landscaping', {
    title: 'Landscaping Companies in Ocala and Marion County, FL',
    description: 'Find landscaping companies in Ocala and Marion County, Florida. Ask for proof of insurance and confirm the scope and price in writing before you hire.',
    heading: 'Hiring a landscaping company',
    body: 'Ordinary landscaping in Florida does not require a DBPR construction contractor license, so a landscaping business should not be judged by the absence of a state contractor license. Ask about insurance, and about any license that applies to the specific work, such as pesticide application.',
    checks: [
      'Ask for proof of liability insurance.',
      'If the company will apply pesticides for hire, ask whether it holds the applicable Florida Department of Agriculture and Consumer Services license.',
      'Get the scope, schedule, and price in writing before work starts.'
    ]
  }],
  ['equine', {
    heading: 'Choosing an equine business in Marion County',
    body: 'This page groups Marion County horse businesses, including boarding, training, veterinary care, feed and tack, and transport. The checks depend on the service. A boarding barn or trainer is not held to the same license rules as a veterinarian, and should not be judged as if it were.',
    checks: [
      'If you are choosing an equine veterinarian, look up that veterinarian\'s Florida license on ' + dbpr + '.',
      'For boarding, training, or hauling, ask what is included, how horses are housed and handled, and for proof of liability insurance.',
      'Visit or call before you commit, and get the rates and responsibilities in writing.'
    ]
  }]
]);

export function categoryGuide(path) {
  const guide = categoryGuides.get(path);
  if (!guide) return '';
  return '<aside class="hiring-guide" aria-labelledby="hiring-guide-title">' +
    '<p class="hiring-guide-kicker">Marion County Hiring &amp; Verification Guide</p>' +
    '<h2 id="hiring-guide-title">' + escape(guide.heading) + '</h2>' +
    '<p>' + guide.body + '</p>' +
    faq('What should I check before '+guide.heading.toLowerCase().replace('marion county','Marion County').replace('hvac','HVAC')+'?', guide.checks) +
    '</aside>';
}

export const categoryGuideCss = '\r\n/* Marion County Hiring & Verification Guide */\r\n' +
  '.hiring-guide{margin:18px 0 22px;padding:18px 20px;background:#fffcf6;border:1px solid #cfc4b0;border-left:4px solid #8a5a12;border-radius:10px;color:#1e2a24}' +
  '.hiring-guide-kicker{margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#8a5a12}' +
  '.hiring-guide h2{margin:0 0 8px;color:#1f4d3a;font-size:1.35rem;line-height:1.25}' +
  '.hiring-guide p{margin:0 0 10px;max-width:72ch}' +
  '.hiring-guide h3{margin:12px 0 6px;font-size:1rem;color:#1f4d3a}' +
  '.hiring-guide ul{margin:0;padding-left:1.2rem}' +
  '.hiring-guide li{margin:4px 0}' +
  '.hiring-guide a{color:#1f4d3a;font-weight:600}\r\n';
