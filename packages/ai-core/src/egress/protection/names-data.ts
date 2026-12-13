/**
 * A2 — word lists for finding names XO was never given. Written by hand for the first market (India, with the names of the
 * diaspora and of the clients and staff an Indian business deals with) and kept small enough to read. They are a starting
 * point, not the detector: context (honorifics, salutations, signatures, roles) and shape find names that are in no list.
 *
 * Every entry is lower case and in Latin script unless stated.
 */

/** Given names: Indian (north, south, east, west, Muslim, Sikh, Christian, Parsi), and common international ones. */
export const GIVEN_NAMES: readonly string[] = `
aarav aarti aarush meera mehak mrinal nalini neeta nupur pallav pranali rajni rasika reena rina sameera sharmila shreyas tanya trisha vrinda aashish aastha abhay abhijit abhinav abhishek aditi aditya adnan afreen afsana agastya ahmed aisha aishwarya
ajay ajit akash akhil akhilesh akshay akshara alka alok alpana amaan aman amar amarjeet amba ambika ameya amina amit amita amitabh
amol amrita amrit amruta anand ananya anant anika anil anirban anirudh anisha anita anjali anju ankit ankita ankur anmol annapurna
anshul anshuman anuj anup anupam anupama anuradha anurag anushka anvi aparna apoorva aradhana archana arif arjun arnab arpita arun
aruna arundhati arvind asha ashok ashwin ashwini asif asim atharva atul avani avinash ayaan ayesha azhar babita babu badal baldev
balaji balwinder bhagat bhagyashree bharat bharathi bhaskar bhavana bhavesh bhavik bhavna bhumi bhupendra bijoy bikash bimal
binod bipin bishnu bobby brijesh chaitanya chakradhar chanchal chandan chandra chandrakant chandrika charan charu chetan chhaya
chinmay chirag chitra daksh daljeet daman darshan darshana dashrath dattatray davinder dayanand deepa deepak deepali deepika
deepti dev devansh devendra devika dhanraj dhanush dharmendra dhawal dheeraj dhruv dilip dimple dinesh disha divya diya durga
eesha ekta eshaan farah farhan farida faisal fatima feroz firoz gagan gaurav gauri gautam gayatri geeta geetanjali girish gitanjali
gopal gopi gourav govind gulshan gunjan gurdeep gurmeet gurpreet gurvinder hamid hari haridas harinder harish harjeet harleen
harpreet harsh harsha harshad harshita harvinder hasan hemant hema hemlata himanshu hina hiren hitesh huma imran inderjit indira
indu irfan ishaan ishan ishita ishwar iqbal jagdish jagjit jai jaideep jaishankar jasbir jaspreet jaswinder jatin javed jaya
jayant jayanti jayashree jayesh jeevan jignesh jitendra jyoti kabir kailash kajal kalpana kamal kamala kamini kamlesh kanchan
kanika kapil karan kareena karthik kartik kashish kaushal kavita kavya keshav ketan khushboo khushi kiran kirti kishan kishore
komal krishna krishnan kritika kumud kunal kusum lakshmi lalit lalita lata laxman laxmi leela lokesh madhav madhavi madhu
madhuri mahendra mahesh mahima maitreyi mala malini mamta manav manish manisha manju manjula manoj mansi meena meenakshi megha
mehul mihir minakshi mira mohan mohini mohit mohsin monika mridula mukesh mukul murali murli nafisa nagendra naina namita
nandini nandita naresh narayan narendra naseem natasha naveen navin navneet nayan neelam neeraj neha nidhi nikhil nikita nilesh
nimisha nirmala nisha nishant nitin nitya niyati omkar omprakash padma pallavi pankaj paras parag parth parvati parveen pawan
payal pooja poonam prabhakar prabhat pradeep pragati pragya prakash pramod pranav pranjal prasad prasanna prashant pratap
prateek pratibha pratik praveen preeti prem prerna prita pritam priti priya priyanka pulkit puneet punit purnima pushpa rachana
rachna radha radhika raghav raghu raghunath rahul rajan rajat rajeev rajendra rajesh rajinder rajiv rajkumar rajni rakesh
rakhi ram ramakrishna raman ramesh rameshwar rani ranjan ranjana ranjit rashid rashmi ratan ravi ravindra rekha renu reshma
revathi rhea richa riddhi rishabh rishi ritesh ritika ritu rohan rohini rohit roshan roshni rubina ruchi rukmini rupa rupali
rupesh sachin sadhana sagar sahil sai sajid sakshi salil salim salma sameer samir sampada sana sandeep sandhya sangeeta
sanjana sanjay sanjeev sanjiv sankalp santosh sapna sarala saraswati sarita sarvesh satish satyam saurabh savita seema shabana
shailendra shailesh shakti shakuntala shalini shankar shanti sharad sharmila shashank shashi shefali shekhar shilpa shirish
shiv shivam shivani shobha shoaib shraddha shravan shreya shrikant shruti shubham shweta siddharth siddhi simran sita smita
sneha sonal sonali sonam sonia soumya sourav subhash sudha sudhir sujata sukhbir sukhwinder sumit sumitra sunanda sundar
sunil sunita supriya suraj surbhi suresh surinder surya sushil sushila sushma swapna swati tanmay tanuja tanvi tara tarun
tejas tushar uday uma umesh upendra urmila usha utkarsh vaibhav vaishali vandana varsha varun vasant vasudha vedant venkat
venkatesh vidya vijay vijaya vikas vikram vimal vinay vineet vinod vipin vipul viraj virendra vishakha vishal vishnu vivek
yamini yash yashwant yogesh yogita yusuf zainab zara zeenat zubair
aadhya aanya abdul abhilasha adarsh afzal aftab ajinkya akanksha amruth anoop arijit aryan ashraf ayush basavaraj bhoomika
chandni chitrangada darshini devraj gajendra ganesh girija gulzar habib heena hrithik indrajit jasleen jasmeet kalyani karishma
keerthi lavanya madan maheshwari manpreet mustafa nagaraj nasreen navya parminder prabhjot rahim rajveer rizwan ruksana sahana
saira sameena sanya sarfaraz shabnam shahid shahnawaz sharmistha shazia sowmya srinivas sriram subramanian suhana sukanya
tabassum tanveer teja tejaswini usman vasundhara yashoda zaheer
aaron adam adrian alan albert alex alexander alice amanda amy andrea andrew angela anna anne anthony antonio ashley barbara ben
benjamin beth brian bruce carl carlos carol caroline catherine charles charlotte chris christina christine christopher claire
craig daniel david deborah dennis diana diane donald donna dorothy douglas edward elizabeth emily emma eric eva fiona frances
francis frank gary george gregory hannah harry heather helen henry ian isabella jack jacob james jane janet jason jeffrey
jennifer jeremy jessica joan john jonathan joseph joshua julia julie justin karen katherine kathleen keith kelly kenneth kevin
kimberly laura lauren linda lisa louise lucy margaret maria marie martin mary matthew melissa michael michelle nancy natalie
nicholas nicole oliver olivia pamela patricia patrick paul peter philip rachel raymond rebecca richard robert roger ronald ruth
ryan samantha samuel sandra sarah scott sean sharon shirley sophia stephanie stephen steven susan teresa thomas timothy
victoria vincent walter william zoe
`
  .split(/\s+/)
  .filter((w) => w !== '');

/** Surnames and family names. */
export const SURNAMES: readonly string[] = `
acharya adhikari agarwal aggarwal agrawal ahluwalia ahmed ahuja ali amin anand ansari apte arora babu bagchi bajaj bajwa bakshi
balakrishnan banerjee bansal barua basu batra bedi bhagat bhalla bhandari bhardwaj bharti bhasin bhat bhatia bhatnagar bhatt
bhattacharya bhosale bindra bisht biswas bose brar chadha chakraborty chakravarty chandra chatterjee chaturvedi chauhan chaudhary
chaudhuri chawla cherian chopra choudhury contractor d'costa d'cruz d'souza dalal dalvi das dasgupta datta dave deol desai
deshmukh deshpande dewan dhar dhawan dhillon dhingra dixit dubey dutt dutta fernandes gadgil gandhi ganguly garg gill goel
gokhale gopalan goswami gowda grewal guha gupta hegde hussain iyengar iyer jadhav jain jaiswal jha joshi juneja kadam kakkar
kale kamath kannan kapoor kapur karnik kashyap kaul kaur khan khanna khatri khurana kohli kothari krishnamurthy krishnan
kulkarni kumar kurian lal lamba malhotra malik mallick mane mathur mathew mehra mehta menon mishra misra mittal modi mohanty
mukherjee murthy nadar nagpal naidu nair nambiar narang narayan narayanan nath nayak nigam pai pal pandey pandit panicker
pant parekh parikh parmar patel pathak patil pawar pillai prabhu prasad puri qureshi raghavan rai raina raj rajan rajput rana
ranade rao rastogi rathore rathod raut rawat reddy roy sabharwal sachdev sahni saini saxena sehgal sen sengupta seth sethi shah
shaikh sharma shastri shenoy shetty shinde shukla siddiqui singh singhal sinha sodhi solanki soni srinivasan srivastava subramaniam
sundaram suri swamy talwar tandon thakkar thakur thomas tiwari trivedi tyagi upadhyay vaidya varghese varma venkataraman verma
vohra wadhwa walia yadav zaveri
agnihotri ambani bachchan bhonsle chhabra deo deora dhoni dravid gavaskar ghosh grover jindal kalra kamble karanth kher kirloskar
lodha mahajan majumdar mallya mazumdar memon merchant mirza mistry nanda oberoi pandya parab patnaik phadke purohit raju sanghvi
sarkar sarin sawant shroff sidhu sood tata tendulkar wadia
anderson baker brown campbell carter clark collins cook davies davis edwards evans fisher foster green hall harris hill hughes
jackson johnson jones kelly king lee lewis martin miller mitchell moore morgan morris murphy parker phillips roberts robinson
rodriguez scott smith stewart taylor thompson turner walker ward watson white williams wilson wood wright young
`
  .split(/\s+/)
  .filter((w) => w !== '');

/**
 * Names that are also ordinary English words (or words of Hindi people write in English letters, "asha" is hope): never a name on
 * their own; still a name after an honorific, a salutation, a role word, or next to another name.
 */
export const AMBIGUOUS_NAMES: ReadonlySet<string> = new Set(
  `
will mark bill may june april august grace hope joy rose dawn faith art ray rich sunny summer angel lily prince king raja rani
jai ram hari dev sai babu lal raj kiran jaya sagar suraj kamal chand chandan prem asha shanti sita uma usha lata mala hema
shakti pushpa sona sonal gold silver ruby amber pearl jade crystal destiny honor jack frank grant hunter mason page reed rich
victor sterling young white brown green black wood hill hall king cook baker carter turner parker walker ward scott lee
gill pal das sen shah roy rai nath jain bose rao lal dutt seth sood gold kaur singh kumar khan ali thomas martin kelly
chandra krishna durga lakshmi laxmi ganesh shiv vishnu narayan
`
    .split(/\s+/)
    .filter((w) => w !== ''),
);

/** Titles and honorifics that come before a name (lower case, no trailing period). */
export const HONORIFICS: ReadonlySet<string> = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'mx',
  'dr',
  'prof',
  'professor',
  'shri',
  'sri',
  'shree',
  'smt',
  'shrimati',
  'kumari',
  'km',
  'sh',
  'late',
  'adv',
  'advocate',
  'ca',
  'er',
  'capt',
  'captain',
  'col',
  'major',
  'lt',
  'sir',
  'madam',
  'dear',
  'janab',
  'begum',
  'sardar',
  'master',
  'baby',
]);

/** Words after which the next capitalised words are a person (salutations, signatures, kin, roles). Lower case. */
export const STRONG_CUES: readonly string[] = [
  'dear',
  'hi',
  'hello',
  'hey',
  'attn',
  'attention',
  'regards',
  'thanks',
  'thank you',
  'sincerely',
  'cheers',
  'yours truly',
  'yours faithfully',
  'yours sincerely',
  'warm regards',
  'kind regards',
  'best regards',
  'name',
  'named',
  'full name',
  'insured name',
  'client name',
  'customer name',
  'proposer name',
  'nominee name',
  'account holder',
  'c/o',
  's/o',
  'd/o',
  'w/o',
  'son of',
  'daughter of',
  'wife of',
  'husband of',
  'father',
  'mother',
  'spouse',
];

/** Words after which capitalised words are a person when they also look like one (not a common English word). Lower case. */
export const WEAK_CUES: readonly string[] = [
  'client',
  'customer',
  'insured',
  'policyholder',
  'policy holder',
  'proposer',
  'nominee',
  'beneficiary',
  'claimant',
  'contact',
  'contact person',
  'spoke to',
  'spoke with',
  'talked to',
  'called',
  'met',
  'meeting with',
  'call with',
  'from',
  'by',
  'cc',
  'with',
  'for',
  'and',
  'agent',
  'manager',
  'owner',
  'director',
  'employee',
  'staff',
  'assigned to',
  'approved by',
  'signed by',
  'prepared by',
  'ask',
  'tell',
  'remind',
  'email',
  'mail',
  'ping',
  'cc:',
  'to',
];

/** The last word of an organisation's name. */
export const ORG_SUFFIXES: ReadonlySet<string> = new Set(
  `
pvt ltd limited llp inc incorporated corp corporation company co industries enterprises enterprise traders trading associates
brokers broking insurance assurance bank finance financial finserv services solutions technologies tech systems exports imports
agencies agency motors pharma pharmaceuticals hospital hospitals clinic foods textiles steels steel constructions builders
developers logistics transport infra infrastructure group holdings ventures partners consultants consultancy labs laboratories
mills jewellers stores mart udyog sons brothers bros chemicals plastics polymers engineering engineers works fabrics garments
exim impex overseas international global securities capital investments realty estates hotels resorts travels tours foundation
trust society academy institute school college university
`
    .split(/\s+/)
    .filter((w) => w !== ''),
);

/**
 * Ordinary English words that are often capitalised in business writing (headings, months, product words). A capitalised run made
 * only of these is not a name. Lower case.
 */
export const COMMON_WORDS: ReadonlySet<string> = new Set(
  `
a about above account accounts action active add address admin after again against agent agreement all also amount an and annual
any april are area as at august available back balance bank based be because been before being below best between bill billing
board both branch brokerage budget business but by call can card case cash category change charge check checked claim claims
client clients close closed code collection come commission committee company complete completed contact contract cost could
credit current customer customers daily data date day days dear december department detail details did different direct
director discount do document documents does done due during each east email end entry error every expense expenses export
february fee file final finance financial first for form forward friday from full fund general get given go good gross group
had has have head health help her here high his home hospital how i if in income india information insurance into invoice is
issue it item items its january july june just key last late latest leave ledger less letter life limit line list loan local
long low main make manager march mark match matched may me meeting member members method mid month monthly more most motor
mr mrs ms much must my name names need net new next no none north not note notes notice november now number october of off
office on one only open or order other our out outstanding over overdue owner page paid part party pay payable payment
payments pending per period personal plan please policy policies premium previous price process product products project
pvt quarter quarterly rate re read received receipt record records reference refund regards region regional register remark
remarks renewal renewed report reports request required review risk row rules sales same saturday schedule second section
see send sent september service services settled settlement share sheet should show since sir so sold some south start
statement status still sub subject submit sum summary sunday support system table take tax team terms than thank thanks that
the their them then there these they third this thursday time to today total tracker transaction transfer tuesday two type
under unpaid until up update updated urgent us use user value vehicle vendor very via was we wednesday week weekly well were
west what when where which while who will with within work would year yearly yes yet you your zone
ok okay hi hello hey team please kindly attached find below above regarding pfa fyi asap eod
monday tuesday wednesday thursday friday saturday sunday jan feb mar apr jun jul aug sep sept oct nov dec
one two three four five six seven eight nine ten eleven twelve hundred thousand lakh lakhs crore crores million billion zero
clause clauses indemnity insured assured sum cover covers peril perils fire marine cargo liability liabilities endorsement deductible
excess rider riders annexure exclusion exclusions warranty warranties subrogation proposal proposals surveyor survey surveys
mediclaim health motor life term accident accidental personal property burglary theft flood earthquake transit engineering
group floater cashless reimbursement hospitalisation hospitalization treatment diagnosis policyholder underwriter underwriting
premium tariff rate quote quotation sanction disbursement emi interest principal tenure collateral guarantee guarantor
gst tds cess surcharge rebate deduction exemption assessment return filing audit auditor compliance regulator irdai sebi rbi
draft final version annex schedule appendix exhibit article chapter part note memo minutes agenda resolution notice circular
guideline guidelines procedure procedures manual handbook rulebook rules rule decision decisions judgment judgments case cases
task tasks step steps stage stages goal goals workflow workflows xo xos knowledge claim evidence source sources
mumbai delhi pune bangalore bengaluru chennai kolkata hyderabad ahmedabad jaipur lucknow surat nagpur indore bhopal noida gurgaon
gurugram thane navi goa kerala karnataka maharashtra gujarat rajasthan punjab haryana bihar odisha assam bengal tamil nadu
andhra pradesh telangana uttar madhya
google microsoft gmail outlook excel word sheets drive whatsapp zoho tally razorpay stripe xo

ask asked asking tell told telling remind reminded call calls called calling meet met send sending sends sent check checking
confirm confirmed confirming share shared sharing pay paying paid approve approved approval approvals reject rejected review
reviewed reviewing follow following followed reply replied replying let lets keep kept make made making need needs needed want
wants wanted think thought know known knew see seen saw look looking looked find found give gave given take took taken put
bring brought hold held try tried use used using move moved create created delete deleted cancel cancelled close note noted
also already always never often sometimes usually maybe perhaps probably however therefore although though because unless
while whether either neither both each every few many much more most other another such same own only just even still
again once twice soon later early today tomorrow yesterday tonight morning evening afternoon night noon week weekend month
year quarter half full empty new old next last first second third final latest current recent previous upcoming
good great better best bad worse worst big small large little high low long short quick slow easy hard simple clear sure
right wrong true false real main major minor important urgent critical normal regular special general total net gross
yes no not none nothing something anything everything someone anyone everyone nobody somebody here there where when why how
what which who whom whose this that these those it its they them their we us our you your he him his she her i me my mine
all any some most several various certain whole entire overall
please kindly thanks thank sorry welcome dear sir madam team everyone guys folks all
hi hello hey hii hlo ok okay k sure fine done noted
can could will would shall should may might must do does did done be is am are was were been being have has had having
get got gotten go goes went gone come came coming
new york london dubai singapore usa uk uae
invoice invoices bill bills receipt receipts voucher vouchers cheque cheques neft rtgs imps upi gst tds pan
policy policies premium premiums claim claims renewal renewals endorsement endorsements cover coverage insurer insurers
broker brokers brokerage commission commissions agent agents ledger ledgers statement statements reconciliation
customer customers client clients vendor vendors supplier suppliers partner partners member members
dashboard report reports summary summaries chart charts table tables row rows column columns sheet sheets file files folder
document documents attachment attachments email emails message messages mail mails inbox chat chats link links
monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october
november december
`
    .split(/\s+/)
    .filter((w) => w !== ''),
);

/** Devanagari honorifics; the next one to three Devanagari words are a name. */
/**
 * Hinglish written in English letters: everyday words that are never a name, so a lower-case word pair before a postposition
 * ("aaj kal se") is not taken for one. Lower case.
 */
export const HINGLISH_COMMON: ReadonlySet<string> = new Set(
  `
aaj kal abhi tak nahi nahin hai hain tha thi the kya kab kaise kyun kyon kaun kahan yahan wahan bhai bhaiya didi ji haan han na
mat lo le liya liye diya diye gaya gayi gaye aaya aayi aaye aayega aayegi jayega jayegi jaega hoga hogi hua hui hue ho hona
karo karna kar kiya kiye karenge karega karegi denge dega degi dena de do dijiye bhej bhejo bhejna bhejdo bhejiye batao bata
bolo bola boli bole baat baatein payment paisa paise rupay rupaye wala wali wale yeh ye woh wo voh mera meri mere tera teri
tere apna apni apne uska uski uske unka unki unke humara hamara aur bhi toh to jaldi please pls plz ok okay accha acha theek
thik sahi galat abhi phir fir kuch sab sabko sabse bahut zyada kam thoda thodi pehle baad mein me se ka ki ke ko ne par pe
tak liye wapas waapas check report file mail call phone number account bank paise jama baki baaki due pending hisab hisaab
tension chinta kaam kam din raat subah shaam hafte mahine saal
`
    .split(/\s+/)
    .filter((w) => w !== ''),
);

/** Hindi (Latin letters) postpositions after a name: "rohan se", "asha ka", "unka". */
export const HINGLISH_POSTPOSITIONS: ReadonlySet<string> = new Set(['se', 'ka', 'ki', 'ke', 'ko', 'ne', 'ji', 'sir', 'madam', 'bhai']);

/** Hindi postpositions and helpers: they end a Devanagari name. */
export const DEVANAGARI_STOP: ReadonlySet<string> = new Set(
  'का की के को ने से में पर है हैं था थी थे और या भी तो जी ही नहीं एक यह वह इस उस अब'.split(' '),
);

export const DEVANAGARI_HONORIFICS: readonly string[] = ['श्री', 'श्रीमती', 'सुश्री', 'कुमारी', 'डॉ', 'डॉ.', 'श्रीमान', 'जनाब', 'बेगम'];
