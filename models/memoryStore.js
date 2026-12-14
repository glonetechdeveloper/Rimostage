// Shared in-memory fallback stores when Supabase is not configured or for local dev testing

export const inMemoryPromoCodes = new Map();
export const inMemoryPrivateMeets = new Map();
export const inMemoryWallets = new Map(); // userId -> balanceKobo
export const inMemoryTransactions = new Map(); // userId -> Array of transactions
export const inMemoryPayoutRequests = [];
export const inMemoryCourses = new Map();
export const inMemoryTickets = new Map(); // userId => []

export const inMemoryCohorts = new Map();
export const inMemoryCohortMembers = new Map(); // key: `${cohortId}:${userId}`
export const inMemoryCohortAnnouncements = new Map(); // key: cohortId => []
export const inMemoryCohortSessions = new Map(); // key: cohortId => []
export const hostPayoutSettings = new Map(); // key: hostId => { subaccount_code, ... }

export const reviewsStore = new Map(); // courseId -> [reviews]
export const notificationsStore = new Map(); // userId -> [notifications]

export const memoryEventsStore = new Map();
export const memoryShareLinksStore = new Map(); // slug -> linkObj
export const memoryGuestsStore = new Map(); // guestToken -> guestObj

export const memoryTiersStore = new Map(); // eventId -> [tier]
export const memoryTicketsE2Store = new Map(); // ticketCode -> ticketObj
export const memoryWaitlistStore = new Map(); // eventId -> [waitlistEntry]

export const memoryCouponsStore = new Map(); // code -> coupon
export const memoryBundlesStore = new Map(); // id -> bundle
export const memorySubscriptionsStore = new Map(); // id -> sub
export const memoryPayoutsLedger = [];

export const memorySectionsStore = new Map();
export const memoryLessonsStore = new Map();
export const memoryProgressStore = new Map();
export const memoryCertificatesStore = new Map();
export const memoryDiscussionsStore = new Map();

export const memoryPollsStore = new Map();
export const memoryQaStore = new Map();
export const memoryCohostsStore = new Map();

export const memoryHostProfiles = new Map(); // slug -> profile
export const recentAdminErrors = [];

export function getOrInitNotifs(userId) {
  if (!notificationsStore.has(userId)) notificationsStore.set(userId, []);
  return notificationsStore.get(userId);
}

// Seed sample cohort programs if memory is empty
if (inMemoryCohorts.size === 0) {
  const seedCohort1 = {
    id: 'cohort-elite-mastermind',
    host_id: 'seed-host-1',
    host_name: 'Dr. Tunde Alabi',
    title: 'Elite Web3 & Cloud Architecture Mastermind',
    description: 'An exclusive monthly inner circle for senior engineers and technical founders. Weekly live interactive stages, architecture reviews, and high-level networking.',
    category: 'inner_circle',
    cadence: 'monthly',
    duration_weeks: 8,
    price_kobo: 2500000,
    price: 25000,
    max_members: 30,
    enrolled_count: 14,
    waitlist_enabled: true,
    is_private: false,
    passkey: null,
    livekit_room_name: 'cohort-elite-mastermind',
    created_at: new Date().toISOString()
  };

  const seedCohort2 = {
    id: 'cohort-product-design-sprint',
    host_id: 'seed-host-2',
    host_name: 'Amara Nwosu',
    title: '6-Week UI/UX & Design Systems Sprint',
    description: 'Hands-on cohort-based program building enterprise design systems in Figma. Real client briefs, stage critique sessions, and portfolio prep.',
    category: 'cohort',
    cadence: 'one_time',
    duration_weeks: 6,
    price_kobo: 3500000,
    price: 35000,
    max_members: 25,
    enrolled_count: 18,
    waitlist_enabled: true,
    is_private: false,
    passkey: null,
    livekit_room_name: 'cohort-product-design',
    created_at: new Date().toISOString()
  };

  const seedCohort3 = {
    id: 'cohort-devops-bootcamp',
    host_id: 'seed-host-3',
    host_name: 'Rimostage Engineering',
    title: 'Weekend Docker & Kubernetes Bootcamp',
    description: 'Free community sprint covering modern containerization and automated deployments for low-bandwidth environments.',
    category: 'bootcamp',
    cadence: 'free',
    duration_weeks: 4,
    price_kobo: 0,
    price: 0,
    max_members: 100,
    enrolled_count: 42,
    waitlist_enabled: true,
    is_private: false,
    passkey: null,
    livekit_room_name: 'cohort-devops-bootcamp',
    created_at: new Date().toISOString()
  };

  inMemoryCohorts.set(seedCohort1.id, seedCohort1);
  inMemoryCohorts.set(seedCohort2.id, seedCohort2);
  inMemoryCohorts.set(seedCohort3.id, seedCohort3);

  inMemoryCohortMembers.set(`${seedCohort1.id}:demo-u1`, {
    id: 'cm-1',
    cohort_id: seedCohort1.id,
    user_id: 'demo-u1',
    user_name: 'Femi Otedola',
    user_email: 'femi@gmail.com',
    status: 'active',
    paid_amount_kobo: 2500000,
    joined_at: new Date(Date.now() - 86400000 * 3).toISOString()
  });

  inMemoryCohortMembers.set(`${seedCohort1.id}:demo-u2`, {
    id: 'cm-2',
    cohort_id: seedCohort1.id,
    user_id: 'demo-u2',
    user_name: 'Bilikisu Musa',
    user_email: 'bilikisu@yahoo.com',
    status: 'waitlist',
    paid_amount_kobo: 0,
    joined_at: new Date(Date.now() - 86400000).toISOString()
  });
}
