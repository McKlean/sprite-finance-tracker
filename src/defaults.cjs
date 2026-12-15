// Default categories, keyword rules and starter accounts.
const categories = [
  // kind: income | expense | saving | transfer
  {id:'salary', name:'Salary', kind:'income', color:'#74d9b1'},
  {id:'other-income', name:'Other income', kind:'income', color:'#5cc8a0'},
  {id:'benefits', name:'Benefits & refunds', kind:'income', color:'#46b08a'},
  {id:'interest', name:'Interest & dividends', kind:'income', color:'#8ee0c0'},
  {id:'rent', name:'Rent & mortgage', kind:'expense', color:'#ef4b61'},
  {id:'bills', name:'Bills & utilities', kind:'expense', color:'#e8bd75'},
  {id:'groceries', name:'Groceries', kind:'expense', color:'#7cc4f5'},
  {id:'eating-out', name:'Eating out', kind:'expense', color:'#f59a6b'},
  {id:'takeaway', name:'Takeaways', kind:'expense', color:'#f27d5c'},
  {id:'transport', name:'Transport', kind:'expense', color:'#a78bfa'},
  {id:'fuel', name:'Fuel', kind:'expense', color:'#8b7bd8'},
  {id:'shopping', name:'Shopping', kind:'expense', color:'#f472b6'},
  {id:'entertainment', name:'Entertainment', kind:'expense', color:'#c084fc'},
  {id:'subscriptions', name:'Subscriptions', kind:'expense', color:'#818cf8'},
  {id:'health', name:'Health & fitness', kind:'expense', color:'#34d399'},
  {id:'insurance', name:'Insurance', kind:'expense', color:'#fbbf24'},
  {id:'loan', name:'Loan repayments', kind:'expense', color:'#fb7185'},
  {id:'fees', name:'Fees & charges', kind:'expense', color:'#f87171'},
  {id:'cash', name:'Cash withdrawals', kind:'expense', color:'#94a3b8'},
  {id:'gifts', name:'Gifts & charity', kind:'expense', color:'#fda4af'},
  {id:'holidays', name:'Holidays & travel', kind:'expense', color:'#38bdf8'},
  {id:'gaming', name:'Gaming & streaming', kind:'expense', color:'#e879f9'},
  {id:'business', name:'Business costs', kind:'expense', color:'#fcd34d'},
  {id:'general', name:'General', kind:'expense', color:'#939cae'},
  {id:'savings', name:'Savings & pots', kind:'saving', color:'#2dd4bf'},
  {id:'investing', name:'Investing (Trading 212)', kind:'saving', color:'#22d3ee'},
  {id:'crypto-buy', name:'Crypto purchases', kind:'saving', color:'#facc15'},
  {id:'transfer', name:'Transfer between accounts', kind:'transfer', color:'#64748b'},
  {id:'uncategorised', name:'Uncategorised', kind:'expense', color:'#6b7280'}
];

// Keyword -> category. Matched against the lower-cased description, first match wins.
const rules = [
  ['tesco|sainsbury|asda|morrisons|aldi|lidl|waitrose|co-op|coop food|iceland|ocado|m&s food|marks & spencer food|farmfoods|spar ', 'groceries'],
  ['mcdonald|kfc|burger king|greggs|subway|nando|pizza hut|costa|starbucks|pret|wagamama|five guys|pub |restaurant|cafe|coffee|bakery', 'eating-out'],
  ['deliveroo|just eat|uber eats|domino|papa john|takeaway', 'takeaway'],
  ['tfl|trainline|national rail|uber trip|uber *trip|bolt|stagecoach|arriva|first bus|avanti|lner|parking|ringgo|easyjet|ryanair', 'transport'],
  ['shell|bp |esso|texaco|jet petrol|petrol|fuel', 'fuel'],
  ['amazon|ebay|argos|currys|primark|next retail|h&m|zara|asos|ikea|b&q|screwfix|boots|the range|temu|shein', 'shopping'],
  ['netflix|spotify|disney|prime video|apple.com/bill|icloud|google one|youtube|patreon|dropbox|adobe|microsoft 365|openai|anthropic|claude|chatgpt|github|notion|nordvpn|crunchyroll', 'subscriptions'],
  ['steam|playstation|xbox|nintendo|epic games|twitch|humble bundle|g2a|eneba', 'gaming'],
  ['cinema|odeon|vue |cineworld|ticketmaster|eventbrite|bowling', 'entertainment'],
  ['gym|puregym|the gym|david lloyd|pharmacy|dentist|optician|specsavers|nhs', 'health'],
  ['british gas|octopus|eon|edf|scottish power|thames water|severn trent|united utilities|bt group|virgin media|sky |vodafone|ee limited|o2|three|giffgaff|council tax|tv licence|broadband', 'bills'],
  ['aviva|admiral|direct line|axa|churchill|insurance|lv=', 'insurance'],
  ['landlord|rent|mortgage|letting', 'rent'],
  ['atm|cash withdrawal|cashpoint|link ', 'cash'],
  ['overdraft|interest charged|monthly fee|account fee|fee ', 'fees'],
  ['booking.com|airbnb|hotel|travelodge|premier inn|expedia|jet2|tui', 'holidays'],
  ['trading 212|trading212', 'investing'],
  ['crypto.com|coinbase|binance|kraken', 'crypto-buy'],
  ['salary|payroll|wages', 'salary'],
  ['interest paid|gross interest|dividend', 'interest'],
  ['hmrc|dwp|universal credit|child benefit|refund', 'benefits']
].map(([pattern, category]) => ({pattern, category, builtin:true}));

const starterAccounts = [
  {name:'Santander Current', provider:'santander', type:'current', color:'#ec0000'},
  {name:'NatWest Current', provider:'natwest', type:'current', color:'#5a287d'},
  {name:'NatWest Savings', provider:'natwest', type:'savings', color:'#7d4ba6'},
  {name:'Monzo Current', provider:'monzo', type:'current', color:'#ff4f40'},
  {name:'Loan', provider:'other', type:'loan', color:'#fb7185'},
  {name:'Trading 212', provider:'trading212', type:'investment', color:'#00b4d8'},
  {name:'Crypto.com', provider:'cryptocom', type:'crypto', color:'#2d6bff'}
];

module.exports = {categories, rules, starterAccounts};
