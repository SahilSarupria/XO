/** Lists of ten small organisations, as people have them: every one with other headings, and other ways of saying when somebody can. */
import { groupDatasets, type PlanWorkspace } from '@xo/understanding';

export const TODAY = '2026-12-28';
const of = <T>(a: readonly T[], i: number): T => a[i % a.length]!;
const list = (filename: string, head: string[], rows: (string | number)[][]) => ({
  sourceId: filename,
  filename,
  rows: [head, ...rows.map((r) => r.map(String))],
});
const world = (...ls: ReturnType<typeof list>[]): PlanWorkspace => ({ datasets: groupDatasets(ls), files: [] }) as unknown as PlanWorkspace;
const m = (n: string): string => n.split(' ')[0]!.toLowerCase();
const F = [
  'Asha',
  'Ben',
  'Cleo',
  'Dev',
  'Elin',
  'Finn',
  'Gita',
  'Hugo',
  'Ines',
  'Jonas',
  'Kira',
  'Liam',
  'Mina',
  'Noor',
  'Omar',
  'Pia',
  'Quinn',
  'Rosa',
  'Sam',
  'Tara',
  'Uma',
  'Vik',
  'Wren',
  'Xena',
];
const L = ['Ward', 'Rao', 'Dahl', 'Shah', 'Okoro', 'Moss', 'Lind', 'Park'];
export const cafe = world(
  list(
    'Team.csv',
    ['Name', 'Email', 'Role', 'Can work', 'Max shifts', 'First aid'],
    F.slice(0, 9).map((f, i) => [
      `${f} ${of(L, i)}`,
      `${f.toLowerCase()}@cafe.example`,
      of(['Kitchen', 'Counter', 'Counter'], i),
      of(['Mon, Tue, Wed, Thu, Fri', 'any', 'Mon-Sat', 'Wed, Thu, Fri, Sat', 'weekends', 'not Monday'], i),
      of([5, 4, 3], i),
      i % 3 === 0 ? 'Yes' : 'No',
    ]),
  ),
  list(
    'Suppliers.csv',
    ['Supplier', 'Contact', 'Email', 'Category'],
    Array.from({ length: 9 }, (_, i) => [`Firm ${i}`, `${F[i + 9]} ${of(L, i)}`, `s${i}@firm.example`, of(['Food', 'Drink'], i)]),
  ),
);
export const event = world(
  list(
    'Guests.csv',
    ['Guest', 'Family', 'Diet', 'Company', 'Email'],
    Array.from({ length: 46 }, (_, i) => [
      `${i < 24 ? F[i] : i === 24 ? 'Tara' : (['Abel', 'Bea', 'Carl', 'Dina', 'Emil', 'Fay', 'Gus', 'Hana', 'Ivo', 'Jill', 'Karl', 'Lea', 'Max', 'Nell', 'Otto', 'Petra', 'Rex', 'Siri', 'Tom', 'Ute', 'Vera', 'Will'][i - 25] ?? 'Zed')} ${of(L, i >> 3)}`,
      `${of(L, i >> 2)}`,
      i % 5 ? 'None' : 'Vegetarian',
      of(['Alder', 'Birk', 'Corn', 'Dune', 'Elm'], i),
      `g${i}@mail.example`,
    ]),
  ),
  list(
    'Rooms.csv',
    ['Room', 'Seats', 'Floor'],
    [
      ['Oak', 12, 1],
      ['Pine', 16, 1],
      ['Birch', 20, 2],
    ],
  ),
);
export const works = world(
  list(
    'Jobs.csv',
    ['Job', 'Area', 'Day', 'Hours', 'Status'],
    Array.from({ length: 22 }, (_, i) => [
      `J-${100 + i}`,
      of(['North', 'South', 'East'], i),
      `2027-01-${String(4 + (i % 5)).padStart(2, '0')}`,
      1 + (i % 6),
      i % 4 ? 'Open' : 'Done',
    ]),
  ),
  list(
    'Crew.csv',
    ['Name', 'Phone', 'Email', 'Driver', 'Off'],
    F.slice(0, 6).map((f, i) => [
      `${f} ${of(L, i)}`,
      `07700 90010${i}`,
      `${f.toLowerCase()}@works.example`,
      i % 2 ? 'Yes' : 'No',
      of(['', 'Friday', '', 'Mon, Tue'], i),
    ]),
  ),
);
export const none = world();

const A1 = [
  'Maya Lopez',
  'Tom Birch',
  'Priya Nair',
  'Oscar Holm',
  'Leah Stone',
  'Ravi Patel',
  'Nina Koch',
  'Dan Frost',
  'Ella Marsh',
  'Yusuf Demir',
  'Clara Voss',
  'Hugo Reyes',
];
export const surgery = world(
  list(
    'Volunteers.csv',
    ['Volunteer', 'Mobile', 'Email', 'Days available', 'Speaks', 'Keyholder', 'Experience'],
    A1.map((n, i) => [
      n,
      `07700 9001${10 + i}`,
      `${n.split(' ')[0]!.toLowerCase()}@help.example`,
      of(['Mon Wed Fri', 'Tuesday and Thursday', 'any day', 'Mon-Thu', 'Saturday', 'weekdays'], i),
      of(['Spanish', 'Hindi', 'German'], i),
      i % 4 === 0 ? 'Yes' : 'No',
      of(['new', 'experienced'], i),
    ]),
  ),
);
export const school = world(
  list(
    'Pupils.csv',
    ['Pupil', 'Class', 'Gender', 'Reading level', 'Parent email'],
    Array.from({ length: 28 }, (_, i) => [
      `${of(['Ada', 'Ben', 'Cara', 'Dino', 'Eva', 'Fred', 'Gwen'], i)} ${of(['Abbot', 'Baker', 'Cole', 'Dunn'], i >> 2)} ${i}`,
      of(['4A', '4B'], i),
      of(['Girl', 'Boy'], i),
      of(['High', 'Middle', 'Low'], i),
      `p${i}@home.example`,
    ]),
  ),
  list(
    'Staff.csv',
    ['Name', 'Subject', 'Email'],
    A1.slice(0, 7).map((n, i) => [n, of(['Maths', 'Art', 'Music'], i), `${n.split(' ')[0]!.toLowerCase()}@school.example`]),
  ),
);
export const conf = world(
  list(
    'Talks.csv',
    ['Talk', 'Speaker', 'Topic', 'Length (min)'],
    Array.from({ length: 18 }, (_, i) => [`Talk ${i + 1}`, `${of(A1, i)}`, of(['Data', 'Design', 'People'], i), of([20, 40], i)]),
  ),
  list(
    'Delegates.csv',
    ['First name', 'Last name', 'Organisation', 'Country', 'Email'],
    Array.from({ length: 60 }, (_, i) => [
      of(A1, i).split(' ')[0]!,
      `${of(A1, i + 3).split(' ')[1]!}${i}`,
      of(['Acme', 'Brio', 'Cobalt', 'Delta', 'Echo', 'Fable'], i),
      of(['UK', 'France', 'Spain'], i),
      `d${i}@conf.example`,
    ]),
  ),
);
export const haul = world(
  list(
    'Deliveries.csv',
    ['Order', 'Customer', 'Town', 'Weight kg', 'Date'],
    Array.from({ length: 30 }, (_, i) => [
      `D${200 + i}`,
      `Shop ${i}`,
      of(['Leeds', 'York', 'Hull', 'Selby'], i),
      20 + ((i * 37) % 180),
      '2027-01-05',
    ]),
  ),
  list(
    'Drivers.csv',
    ['Driver', 'Van', 'Email', 'Holiday from', 'Holiday to'],
    A1.slice(0, 5).map((n, i) => [
      n,
      `V${i + 1}`,
      `${n.split(' ')[0]!.toLowerCase()}@haul.example`,
      i === 2 ? '2027-01-06' : '',
      i === 2 ? '2027-01-12' : '',
    ]),
  ),
);

const A2 = [
  'Anneke Visser',
  'Bruno Costa',
  'Chidi Eze',
  'Dalia Haddad',
  'Erik Lund',
  'Farah Aziz',
  'Goran Ilic',
  'Hana Sato',
  'Imran Khan',
  'Julia Weiss',
  'Kofi Mensah',
  'Lucia Romano',
  'Mateo Ruiz',
  'Nadia Orlov',
];
export const club = world(
  list(
    'Members.csv',
    ['Member', 'E-mail', 'Level', 'Boat', 'Weeknights'],
    Array.from({ length: 26 }, (_, i) => [
      `${of(A2, i).split(' ')[0]!} ${of(A2, i + (i >= 14 ? 4 : 1)).split(' ')[1]!}`,
      `m${i}@row.example`,
      of(['Beginner', 'Intermediate', 'Advanced'], i),
      of(['Blue', 'Red'], i),
      of(['Tue, Thu', 'Mon-Wed', 'any'], i),
    ]),
  ),
);
export const clinic = world(
  list(
    'Nurses.csv',
    ['Nurse', 'Email', 'Grade', 'Unavailable', 'Max shifts per week'],
    A2.map((n, i) => [
      n,
      `${m(n)}@ward.example`,
      of(['Senior', 'Junior', 'Junior'], i),
      of(['', 'Sunday', 'Mon, Tue', '', 'nights'], i),
      of([5, 4], i),
    ]),
  ),
  list(
    'Patients.csv',
    ['Patient', 'Phone', 'Visit type'],
    Array.from({ length: 12 }, (_, i) => [
      `${of(A2, i + 2).split(' ')[0]!} ${of(A2, i + 7).split(' ')[1]!}`,
      `0770090030${i}`,
      of(['Check-up', 'New'], i),
    ]),
  ),
);
export const shop = world(
  list(
    'Staff.csv',
    ['First name', 'Surname', 'Work email', 'Days off', 'Department', 'Till trained'],
    A2.slice(0, 10).map((n, i) => [
      n.split(' ')[0]!,
      n.split(' ')[1]!,
      `${m(n)}@shop.example`,
      of(['Sat', 'Wed, Thu', '', 'Sunday'], i),
      of(['Floor', 'Stock'], i),
      i % 2 ? 'Yes' : 'No',
    ]),
  ),
);
export const agency = world(
  list(
    'Leads.csv',
    ['Company', 'Contact', 'Region', 'Value', 'Stage'],
    Array.from({ length: 34 }, (_, i) => [
      `Lead ${i + 1}`,
      of(A2, i),
      of(['North', 'South', 'West'], i),
      1000 + ((i * 731) % 9000),
      of(['New', 'Contacted', 'Lost'], i),
    ]),
  ),
  list(
    'Reps.csv',
    ['Rep', 'Email'],
    A2.slice(0, 4).map((n) => [n, `${m(n)}@agency.example`]),
  ),
);
export const camp = world(
  list(
    'Kids.csv',
    ['Name', 'Age', 'School', 'Friend', 'Swims'],
    Array.from({ length: 36 }, (_, i) => [
      `${of(['Aya', 'Bo', 'Cy', 'Di', 'Ed', 'Flo'], i)} ${of(['Hill', 'Ives', 'Jay', 'Kerr', 'Lamb', 'Moor'], (i / 6) | 0)}`,
      7 + (i % 6),
      of(['Oak', 'Elm', 'Ash'], i),
      '',
      i % 3 ? 'Yes' : 'No',
    ]),
  ),
  list(
    'Leaders.csv',
    ['Leader', 'Phone', 'Email'],
    A2.slice(5, 11).map((n, i) => [n, `07700 90040${i}`, `${m(n)}@camp.example`]),
  ),
);

const A3 = [
  'Agnes Bell',
  'Bashir Noor',
  'Carla Dunn',
  'Derek Hong',
  'Esme Park',
  'Felix Grau',
  'Greta Holt',
  'Hamza Ali',
  'Ingrid Moe',
  'Jamal Reed',
  'Karin Voss',
  'Leo Finch',
  'Maud Tait',
  'Nils Berg',
  'Olga Petrova',
  'Percy Lamb',
];
export const choir = world(
  list(
    'Choir.csv',
    ['Singer', 'Voice', 'Years', 'Email', 'Car'],
    Array.from({ length: 32 }, (_, i) => [
      i < 16 ? A3[i]! : `${A3[i - 16].split(' ')[0]!} ${of(A3, i).split(' ')[1]!}`,
      of(['Soprano', 'Alto', 'Tenor', 'Bass'], i),
      1 + (i % 9),
      `v${i}@choir.example`,
      i % 4 ? 'No' : 'Yes',
    ]),
  ),
);
export const kitchen = world(
  list(
    'Employees.csv',
    ['Employee', 'Position', 'Email', 'Availability', 'Hours per week'],
    A3.slice(0, 11).map((n, i) => [
      n,
      of(['Chef', 'Waiter', 'Waiter', 'Bar'], i),
      `${m(n)}@bistro.example`,
      of(['Wed-Sun', 'evenings', 'any', 'Fri, Sat, Sun', 'not Sunday'], i),
      of([38, 20, 30], i),
    ]),
  ),
);
export const charity = world(
  list(
    'Helpers.csv',
    ['Name', 'Mobile', 'Email', 'Free on', 'DBS checked'],
    A3.slice(3, 15).map((n, i) => [
      n,
      `0770090050${i}`,
      `${m(n)}@aid.example`,
      of(['Saturday', 'Mon and Wed', 'weekdays', 'every day'], i),
      i % 3 ? 'Yes' : 'No',
    ]),
  ),
  list(
    'Households.csv',
    ['Household', 'Postcode', 'Parcels', 'Street'],
    Array.from({ length: 27 }, (_, i) => [`Family ${i + 1}`, of(['N1', 'N4', 'N7'], i), 1 + (i % 3), `Road ${i}`]),
  ),
);
export const uni = world(
  list(
    'Class.csv',
    ['Student', 'Programme', 'Mark', 'Home country', 'Mail'],
    Array.from({ length: 45 }, (_, i) => [
      `${of(A3, i).split(' ')[0]!} ${of(A3, i + ((i / 16) | 0) * 3).split(' ')[1]!} ${(i / 16) | 0 || ''}`.trim(),
      of(['Law', 'Business', 'Physics'], i),
      40 + ((i * 17) % 55),
      of(['Norway', 'Kenya', 'Japan', 'Chile'], i),
      `s${i}@uni.example`,
    ]),
  ),
  list(
    'Topics.csv',
    ['Topic', 'Supervisor'],
    Array.from({ length: 9 }, (_, i) => [`Topic ${i + 1}`, of(A3, i)]),
  ),
);
export const office = world(
  list(
    'Desk team.csv',
    ['Name', 'Email', 'Office', 'Senior', 'Away from', 'Away until'],
    A3.slice(4, 14).map((n, i) => [
      n,
      `${m(n)}@desk.example`,
      of(['Oslo', 'Bergen'], i),
      i % 3 ? 'No' : 'Yes',
      i === 2 ? '2027-01-04' : '',
      i === 2 ? '2027-01-08' : '',
    ]),
  ),
);

const A4 = [
  'Alma Reyes',
  'Bjorn Dahl',
  'Celia Marsh',
  'Dario Conti',
  'Edith Osei',
  'Fabian Kurz',
  'Gwen Pryce',
  'Hassan Malik',
  'Iona Shaw',
  'Jorge Lima',
  'Keiko Mori',
  'Lars Holm',
  'Mira Patel',
  'Noel Byrne',
  'Ottilie Wood',
  'Paolo Neri',
  'Rhea Sen',
  'Stefan Wolf',
];
export const museum = world(
  list(
    'Guides.csv',
    ['Guide', 'Email', 'Languages', 'Days', 'First aider', 'Contract'],
    A4.slice(0, 12).map((n, i) => [
      n,
      `${m(n)}@museum.example`,
      of(['English', 'French', 'German'], i),
      of(['Tue-Sun', 'weekends', 'Tue, Wed, Thu', 'any day'], i),
      i % 4 === 1 ? 'Yes' : 'No',
      of(['Full', 'Part'], i),
    ]),
  ),
);
export const league = world(
  list(
    'Players.csv',
    ['Player', 'Rating', 'Position', 'Club', 'Email'],
    Array.from({ length: 24 }, (_, i) => [
      `${of(A4, i).split(' ')[0]!} ${of(A4, i + (i >= 18 ? 5 : 0)).split(' ')[1]!}`,
      40 + ((i * 13) % 50),
      of(['Keeper', 'Defender', 'Forward', 'Midfield'], i),
      of(['Lions', 'Hawks', 'Bears'], i),
      `p${i}@league.example`,
    ]),
  ),
);
export const farm = world(
  list(
    'Pickers.csv',
    ['Name', 'Phone', 'Can drive', 'Not available'],
    A4.slice(2, 12).map((n, i) => [n, `0770090060${i}`, i % 3 ? 'No' : 'Yes', of(['', 'Mon', '7 January', ''], i)]),
  ),
  list(
    'Fields.csv',
    ['Field', 'Crop', 'Rows', 'Farm'],
    Array.from({ length: 14 }, (_, i) => [`F${i + 1}`, of(['Kale', 'Leek'], i), 10 + ((i * 7) % 30), of(['Upper', 'Lower'], i)]),
  ),
);
export const wedding = world(
  list(
    'Invitees.csv',
    ['Name', 'Party', 'Menu', 'Age group', 'Language'],
    Array.from({ length: 52 }, (_, i) => [
      `${of(A4, i).split(' ')[0]!} ${of(['Abel', 'Brand', 'Cruz', 'Dorn', 'Egan', 'Fry', 'Gold'], (i / 4) | 0)}${(i / 18) | 0 || ''}`,
      `Party ${((i / 4) | 0) + 1}`,
      of(['Meat', 'Fish', 'Vegan'], i),
      of(['Adult', 'Adult', 'Child'], i),
      of(['Spanish', 'English'], (i / 8) | 0),
    ]),
  ),
);
export const firm = world(
  list(
    'Consultants.csv',
    ['First Name', 'Last Name', 'E-mail', 'Skill', 'Site'],
    A4.slice(6, 16).map((n, i) => [
      n.split(' ')[0]!,
      n.split(' ')[1]!,
      `${m(n)}@firm.example`,
      of(['Tax', 'Audit', 'Payroll'], i),
      of(['Porto', 'Lyon'], i),
    ]),
  ),
  list(
    'Cases.csv',
    ['Case', 'Type', 'Budget', 'Due', 'State'],
    Array.from({ length: 21 }, (_, i) => [
      `C-${500 + i}`,
      of(['Tax', 'Audit', 'Payroll'], i),
      2000 + ((i * 977) % 7000),
      `2027-01-${10 + (i % 15)}`,
      of(['Waiting', 'Running', 'Closed'], i),
    ]),
  ),
);

const A5 = [
  'Ahmed Saleh',
  'Britt Olsen',
  'Caleb Stone',
  'Dina Kovac',
  'Emeka Obi',
  'Freya Lund',
  'Gianni Riva',
  'Heidi Baum',
  'Ismail Kaya',
  'Joanna Lis',
  'Kenji Abe',
  'Laila Amin',
  'Marco Pini',
  'Nora Quist',
  'Oscar Vega',
  'Petra Novak',
  'Rafi Levy',
  'Sanna Heikki',
  'Tobias Funk',
  'Una Kelly',
];
export const pool = world(
  list(
    'Lifeguards.csv',
    ['Name', 'Email', 'Level', 'Available days', 'Max per week'],
    A5.slice(0, 14).map((n, i) => [
      n,
      `${m(n)}@pool.example`,
      of(['Senior', 'Junior', 'Trainee'], i),
      of(['Mon-Fri', 'any', 'Sat, Sun', 'Tue, Thu, Sat'], i),
      of([5, 3, 2], i),
    ]),
  ),
);
export const sales = world(
  list(
    'Prospects.csv',
    ['Prospect', 'City', 'Size', 'Status', 'Phone'],
    Array.from({ length: 30 }, (_, i) => [
      `Shop ${i + 1}`,
      of(['Milan', 'Turin', 'Genoa', 'Rome'], i),
      5 + ((i * 11) % 60),
      of(['Open', 'Won', 'Dead'], i),
      `02 555 ${1000 + i}`,
    ]),
  ),
  list(
    'Sellers.csv',
    ['Seller', 'Email', 'City', 'Car'],
    A5.slice(8, 13).map((n, i) => [n, `${m(n)}@sell.example`, of(['Milan', 'Turin', 'Genoa', 'Rome'], i), i % 2 ? 'No' : 'Yes']),
  ),
);
export const course = world(
  list(
    'Trainees.csv',
    ['Trainee', 'Department', 'Grade', 'Laptop', 'Email'],
    Array.from({ length: 27 }, (_, i) => [
      `${of(A5, i).split(' ')[0]!} ${of(A5, i + (i >= 20 ? 3 : 0)).split(' ')[1]!}`,
      of(['HR', 'Finance', 'Legal', 'IT'], i),
      of(['A', 'B', 'C'], i),
      i % 2 ? 'Yes' : 'No',
      `t${i}@co.example`,
    ]),
  ),
);
export const gala = world(
  list(
    'Gala guests.csv',
    ['Guest', 'Company', 'Diet', 'VIP', 'Partner of'],
    Array.from({ length: 60 }, (_, i) => [
      `${of(A5, i).split(' ')[0]!} ${of(['Ash', 'Bay', 'Cole', 'Dent', 'Ely', 'Ford', 'Gray', 'Hull', 'Ince', 'Joy'], (i / 6) | 0)}`,
      of(['Nord', 'Sund', 'Vest', 'Berg', 'Dal'], i),
      of(['None', 'Vegetarian', 'Halal'], i),
      i % 10 ? 'No' : 'Yes',
      '',
    ]),
  ),
);
export const hostel = world(
  list(
    'Crew.csv',
    ['Name', 'Role', 'Works', 'Email', 'Days off'],
    A5.slice(3, 12).map((n, i) => [
      n,
      of(['Reception', 'Cleaning', 'Bar'], i),
      of(['mornings', 'evenings', 'any'], i),
      `${m(n)}@hostel.example`,
      of(['Mon', '', 'Sat, Sun'], i),
    ]),
  ),
  list(
    'Dorms.csv',
    ['Dorm', 'Beds', 'Floor'],
    [
      ['Blue', 8, 1],
      ['Red', 6, 1],
      ['Green', 10, 2],
    ],
  ),
  list(
    'Travellers.csv',
    ['Traveller', 'Group', 'Gender', 'Country'],
    Array.from({ length: 22 }, (_, i) => [
      `${of(A5, i + 2).split(' ')[0]!} ${of(['Aoki', 'Bond', 'Cho', 'Diaz'], i)}`,
      `G${((i / 3) | 0) + 1}`,
      of(['F', 'M'], i),
      of(['Peru', 'Korea', 'Italy'], i),
    ]),
  ),
);

const A6 = [
  'Abena Mensah',
  'Boris Kern',
  'Chloe Hart',
  'Daan Smit',
  'Elsa Virtanen',
  'Femi Ade',
  'Gloria Paz',
  'Henrik Blom',
  'Ilse Kramer',
  'Jamila Said',
  'Kurt Weber',
  'Lin Zhao',
  'Mateus Reis',
  'Nina Falk',
  'Otto Brandt',
  'Pilar Gomez',
  'Quentin Roy',
  'Ruth Avery',
  'Sven Dahl',
  'Tala Haddad',
];
export const theatre = world(
  list(
    'Ushers.csv',
    ['Name', 'E-mail', 'Speaks sign language', 'Can do', 'Experience'],
    A6.slice(0, 13).map((n, i) => [
      n,
      `${m(n)}@stage.example`,
      i % 5 === 0 ? 'Yes' : 'No',
      of(['Thu, Fri, Sat', 'any', 'weekends', 'Mon-Thu'], i),
      of(['New', 'Experienced'], i),
    ]),
  ),
);
export const camp2 = world(
  list(
    'Scouts.csv',
    ['Scout', 'Patrol', 'Age', 'Swimmer', 'Parent'],
    Array.from({ length: 30 }, (_, i) => [
      `${of(A6, i).split(' ')[0]!} ${of(['Ek', 'Ash', 'Lind'], (i / 10) | 0)}`,
      of(['Fox', 'Owl', 'Wolf', 'Bear', 'Hare'], i),
      10 + (i % 5),
      i % 3 ? 'Yes' : 'No',
      `parent${i}@mail.example`,
    ]),
  ),
  list(
    'Activities.csv',
    ['Activity', 'Leader', 'Places'],
    [
      ['Climbing', 'Kurt Weber', 10],
      ['Canoeing', 'Lin Zhao', 8],
      ['Archery', 'Nina Falk', 12],
    ],
  ),
);
export const garage = world(
  list(
    'Repairs.csv',
    ['Job no', 'Vehicle', 'Kind', 'Est. hours', 'Promised'],
    Array.from({ length: 18 }, (_, i) => [
      `R${700 + i}`,
      of(['Van', 'Car', 'Lorry'], i),
      of(['Brakes', 'Engine', 'Body'], i),
      1 + ((i * 3) % 7),
      `2027-01-0${4 + (i % 5)}`,
    ]),
  ),
  list(
    'Mechanics.csv',
    ['Mechanic', 'Mobile', 'Email', 'Good at', 'Holiday'],
    A6.slice(9, 14).map((n, i) => [
      n,
      `0770090070${i}`,
      `${m(n)}@garage.example`,
      of(['Engine', 'Brakes', 'Body'], i),
      i === 1 ? '5 January' : '',
    ]),
  ),
);
export const school2 = world(
  list(
    'Year 5.csv',
    ['Child', 'Table now', 'Boy or girl', 'Maths level', 'Needs front seat'],
    Array.from({ length: 28 }, (_, i) => [
      `${of(A6, i).split(' ')[0]!} ${of(['Ito', 'Orr'], (i / 20) | 0)}`,
      1 + (i % 7),
      of(['Girl', 'Boy'], i),
      of(['High', 'Mid', 'Low', 'Mid'], i),
      i % 9 ? 'No' : 'Yes',
    ]),
  ),
);
export const church = world(
  list(
    'Volunteers list.csv',
    ['First name', 'Last name', 'Email', 'Sundays free', 'Likes'],
    A6.slice(2, 18).map((n, i) => [
      n.split(' ')[0]!,
      n.split(' ')[1]!,
      `${m(n)}@parish.example`,
      of(['1st and 3rd', 'all', '', '2nd'], i),
      of(['Coffee', 'Welcome', 'Music'], i),
    ]),
  ),
);
