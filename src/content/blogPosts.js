// ManiPOS blog content. Posts go live automatically when publishedAt <= now.
// Keyword research (Google Trends, Kenya, past 12 months):
//  - "pos system" (avg interest 22) dominates; top related queries:
//    "pos system price" (100), "pos system software" (89), "pos system meaning" (41)
//  - "point of sale" avg 8; rising query "what is point of sale" (+80%)
//  - "inventory management system" leads inventory searches
// Next week's three posts are scheduled and auto-publish on their dates.

export const BLOG_AUTHOR = 'ManiPOS Team';

export const BLOG_POSTS = [
  {
    slug: 'pos-system-price-kenya-restaurant-guide',
    title: 'POS System Price in Kenya: What a Restaurant Really Pays in 2026/2027',
    metaTitle: 'POS System Price in Kenya (2026) | Restaurant POS Costs Explained | ManiPOS',
    description:
      'Compare POS system prices in Kenya for restaurants and cafés — hardware, software, M-Pesa fees, setup and support — and learn how to choose a POS system that pays for itself in Nairobi.',
    excerpt:
      'What does a restaurant POS system actually cost in Kenya? We break down hardware, software, setup, training and M-Pesa transaction fees so you can budget with confidence.',
    category: 'Pricing',
    keywords: ['pos system price', 'pos system price in Kenya', 'restaurant POS system Kenya', 'POS system Nairobi'],
    publishedAt: '2026-12-27T08:00:00+03:00',
    readTime: '9 min read',
    accent: '#f59e0b',
    blocks: [
      { type: 'p', text: 'If your restaurant in Nairobi or Mombasa is ready to move off handwritten order pads and WhatsApp orders, the first question is usually the same: what does a POS system cost in Kenya? The honest answer is that a POS system price depends on hardware, software, payment features and how many outlets you run — and the upfront figure is only part of the story.' },
      { type: 'p', text: 'This guide breaks down every cost you should budget for, compares typical price bands with ManiPOS options, and shows how to tell whether a restaurant POS will actually pay for itself.' },
      { type: 'h2', text: 'How much does a POS system cost in Kenya?' },
      { type: 'p', text: 'For a single restaurant or café in Kenya, you should budget for three separate costs: the software subscription, the point-of-sale hardware (or tablet/computer you already own), and the transaction or onboarding costs. A simple cloud POS with online ordering, M-Pesa payments, kitchen display and reporting is far more affordable than most owners expect — especially when you compare it with the cost of till shortages, wrong orders and food waste.' },
      { type: 'ul', items: [
        'Software: monthly subscription depending on outlets, brands and advanced modules such as inventory, HR and multi-branch reporting.',
        'Hardware: a touchscreen POS terminal or a computer/tablet you already own, plus a thermal receipt printer and optionally a kitchen printer.',
        'Setup and training: menu setup, staff training, printer configuration and M-Pesa integration.',
        'Transaction fees: what your payment provider charges per M-Pesa or card payment. These are separate from your POS subscription.'
      ] },
      { type: 'h2', text: 'Typical POS system price bands in Kenya' },
      { type: 'p', text: 'Prices in the Kenyan market vary widely because “POS system” can mean anything from a basic cash-register app to a full restaurant management platform. Cloud POS platforms usually fall into these bands:' },
      { type: 'ul', items: [
        'Starter cloud POS (1 outlet, basic billing, M-Pesa, receipts): around KSh 5,000–10,000 per month.',
        'Growth restaurant POS (multiple outlets or brands, kitchen display, tables, inventory, CRM): around KSh 10,000–15,000 per month.',
        'Enterprise / multi-branch groups (unlimited outlets, full inventory ERP, HR, expenses, priority support): KSh 20,000–30,000+ per month.',
        'One-time onboarding and setup: commonly KSh 15,000–95,000 depending on menus, outlets and training.',
        'POS hardware: a 15-inch touchscreen terminal typically runs from about KSh 45,000 to KSh 120,000; thermal receipt printers from around KSh 15,000 to KSh 35,000. Many restaurants start with a laptop, desktop or existing tablet before investing in dedicated hardware.'
      ] },
      { type: 'callout', title: 'Rule of thumb', text: 'If a POS system does not save more in stock, till accuracy and staff time than it costs each month, it is too expensive — regardless of the sticker price.' },
      { type: 'h2', text: 'What “pos system price” searches often miss' },
      { type: 'p', text: 'The quoted monthly fee is rarely the full cost. Before you sign up, ask about these four items:' },
      { type: 'ul', items: [
        'Payment fees and settlement: who holds guest payments, how fast you get paid, and what percentage M-Pesa or card processing costs.',
        'Hidden module charges: some systems charge extra for kitchen display, inventory, loyalty, HR or additional users.',
        'Hardware lock-in: can the system run on a normal computer, tablet or Android device you already own?',
        'Support and training: is onboarding included, and who do you call at 7pm on a Friday when service is busy?'
      ] },
      { type: 'h2', text: 'ManiPOS pricing for Kenyan restaurants' },
      { type: 'p', text: 'ManiPOS is a cloud-based restaurant POS built for Kenyan and East African food businesses. Because every restaurant has different outlets, brands, modules, menu setup, training and support needs, ManiPOS pricing is quoted per restaurant rather than published as one fixed package price. Contact sales@manipos.com for a tailored quotation.' },
      { type: 'ul', items: [
        'Starter: 1 outlet and 1 brand, cloud POS with offline mode (after first sync), digital QR menu and microsite ordering, M-Pesa Paybill/Till/cash billing, thermal receipts, daily sales and shift reports.',
        'Growth: up to 3 outlets and 5 brands, kitchen display system (KDS), table management and floor plan, inventory with recipes and food costing, channel commissions and profitability reports, guest CRM, loyalty and feedback, staff roles and approvals.',
        'Enterprise: unlimited outlets and brands, full inventory ERP with suppliers and stock counts, HR and staff advances, expense management, Uber Eats/Glovo/Bolt Food intake, push order alerts and priority support.',
        'Delivery-only: a zero-commission microsite ordering link and dashboard for kitchens that are not ready for a full POS.',
        'Feedback-only: guest feedback forms with QR placements and instant alerts.'
      ] },
      { type: 'p', text: 'Every plan starts with a 14-day free trial. Onboarding covers menu configuration, printer setup, M-Pesa integration and staff training, and is included in your tailored quotation.' },
      { type: 'h3', text: 'Request a ManiPOS quotation', link: '/#pricing' },
      { type: 'h2', text: 'How to calculate whether a POS system is worth it' },
      { type: 'p', text: 'A simple way to justify the price to your partners or landlord is to add up what the restaurant leaks every month without accurate controls:' },
      { type: 'ol', items: [
        'Till shortages and unattributed cash: even a small daily difference adds up to tens of thousands of shillings per month.',
        'Wrong or lost orders during peak service: every re-fired plate is wasted food and a slow table.',
        'Stock loss and over-portioning: unmeasured oil, meat and packaging are among the largest hidden costs in a Nairobi kitchen.',
        'Manager time spent compiling reports manually: time that could go into service quality and marketing.'
      ] },
      { type: 'p', text: 'If the system recovers even a few litres of cooking oil and a handful of till variances each week, the monthly subscription is covered many times over.' },
      { type: 'quote', text: 'The right POS system price is not the cheapest one — it is the one that gives you accurate stock, faster service and a clear view of your profit every day.' },
      { type: 'h2', text: 'Frequently asked questions' },
      { type: 'h3', text: 'How much does a restaurant POS system cost in Kenya per month?' },
      { type: 'p', text: 'Cloud POS subscriptions vary with outlets, brands and modules. ManiPOS does not publish one fixed package price — your quotation is tailored to your restaurant setup, onboarding, training and support needs. Contact sales@manipos.com for a quote.' },
      { type: 'h3', text: 'Can I use my own laptop or tablet as a POS?' },
      { type: 'p', text: 'Yes. ManiPOS runs in any modern browser on Windows, Mac, Android tablets and iPads. A dedicated touchscreen terminal is optional — many restaurants start on existing hardware and add touchscreens and printers later.' },
      { type: 'h3', text: 'Does ManiPOS charge commission on deliveries or microsite orders?' },
      { type: 'p', text: 'No. ManiPOS charges no commission on your own microsite or delivery-only channel. You simply pay your normal payment provider fees for M-Pesa or card transactions.' },
      { type: 'cta', title: 'Try ManiPOS free for 14 days', text: 'Start on any plan, get your menu and M-Pesa payments configured, and see what your real margins look like.', primaryLabel: 'Start free trial', primaryHref: '/#signup', secondaryLabel: 'See pricing', secondaryHref: '/#pricing' }
    ]
  },
  {
    slug: 'best-restaurant-pos-system-nairobi-features',
    title: 'Best POS System for Restaurants in Nairobi: 9 Features to Check Before You Buy',
    metaTitle: 'Best Restaurant POS System in Nairobi (2026) | 9 Must-Have Features | ManiPOS',
    description:
      'Looking for the best POS system for your restaurant in Nairobi? Check these 9 features — M-Pesa payments, kitchen display, inventory, microsite ordering, reporting and reliable connectivity.',
    excerpt:
      'Not every POS system is built for a busy Nairobi restaurant. Here are the nine features that separate a basic cashier app from a complete restaurant operating system.',
    category: 'Restaurant Operations',
    keywords: ['pos system software', 'best POS system in Kenya', 'restaurant POS system Nairobi', 'restaurant management software Kenya'],
    publishedAt: '2026-12-27T09:30:00+03:00',
    readTime: '8 min read',
    accent: '#22c55e',
    blocks: [
      { type: 'p', text: 'Search for a POS system in Kenya and you will find dozens of options — from simple billing apps to full restaurant management systems. For a busy restaurant in Nairobi, the difference between a POS that helps and one that gets abandoned after a month comes down to a handful of features that matter during real service.' },
      { type: 'p', text: 'This checklist covers the nine features to insist on before you choose POS system software for a restaurant, café, lounge or cloud kitchen in Nairobi.' },
      { type: 'h2', text: '1. M-Pesa payments that fit how your guests actually pay' },
      { type: 'p', text: 'M-Pesa is how most Kenyan guests pay. Your POS should support Paybill, Till (Buy Goods) and Send Money confirmations, plus card payments and change for cash. It should also let you choose how customers pay on your online microsite: directly to your own Paybill, Till or M-Pesa number, or through an online checkout such as Paystack so payments confirm automatically.' },
      { type: 'h2', text: '2. Offline mode that keeps service running — with honest limits' },
      { type: 'p', text: 'ManiPOS includes an offline mode for devices that have already loaded the POS online once. The menu, tables, charges and staff PIN login are cached on the device; if the internet drops, cashiers can keep taking orders and printing receipts, and queued orders sync automatically when the connection returns. First-time setup, new staff logins and live M-Pesa or card payments still need internet, so plan a backup connection such as a second SIM hotspot for busy Friday nights.' },
      { type: 'h2', text: '3. Kitchen Display System (KDS) and kitchen tickets' },
      { type: 'p', text: 'Orders should reach the kitchen instantly — on a kitchen screen, a printed ticket or both. Look for loud order alerts, clear ticket times, the ability to re-open or add items to an ongoing order, and separate stations if you have a grill, fryer and bar.' },
      { type: 'h2', text: '4. Table management, floor plan and QR ordering' },
      { type: 'p', text: 'For dine-in service, waiters need a live floor map showing which tables are occupied, what has been ordered and what is ready. A guest-facing QR menu with table numbers lets guests order and add extra items like drinks or dessert to the same bill without flagging a waiter.' },
      { type: 'h2', text: '5. Inventory, recipes and real food cost' },
      { type: 'p', text: 'A POS that only records sales cannot tell you whether you are making money. You need recipes linked to ingredients, stock deductions, closing stock counts, usage tracking and waste logs. When the system knows that one plate of Jollof uses a measured portion of rice, oil and chicken, you can see your true food cost percentage instead of guessing.' },
      { type: 'h2', text: '6. Delivery channels in one queue' },
      { type: 'p', text: 'If you use Glovo, Uber Eats, Bolt Food or your own microsite, orders should land in the same kitchen queue with channel labels and commissions applied. That gives you one operational view instead of a phone per aggregator.' },
      { type: 'h2', text: '7. Staff roles, permissions and HR' },
      { type: 'p', text: 'Not every staff member should see discounts, voids, reports or bank details. Look for role-based permissions, shift tracking, and built-in HR tools like leave requests, salary advances, overtime and staff ID cards. This reduces internal losses and saves managers hours of paperwork.' },
      { type: 'h2', text: '8. Reports that answer profit questions, not just sales totals' },
      { type: 'p', text: 'Daily sales reports are useful, but restaurant owners need to see gross margin, channel commissions, payment fees, taxes and top-selling items. Branded daily, weekly and monthly reports — delivered by email and archived in the dashboard — make it easy to review performance without sitting at the till.' },
      { type: 'h2', text: '9. Guest feedback and loyalty built in' },
      { type: 'p', text: 'The cheapest marketing is a guest who comes back. Choose a POS that captures guest details, rewards repeat visits and collects post-meal feedback through a short QR survey. Instant alerts to managers mean service issues get resolved while the guest is still in the restaurant.' },
      { type: 'callout', title: 'Nairobi buying checklist', text: 'Before paying for any POS system, ask for a live demo using your own menu, a test M-Pesa payment and a sample end-of-day report. If the vendor cannot show those three things, keep looking.' },
      { type: 'h2', text: 'Why ManiPOS fits Nairobi restaurants' },
      { type: 'p', text: 'ManiPOS bundles these nine essentials into one cloud platform: touchscreen POS with offline mode, kitchen display, table management, microsite ordering, M-Pesa and Paystack payments, inventory with recipes and COGS, delivery intake, HR, reports and guest feedback. It works on a laptop, desktop, tablet or dedicated POS terminal, so you can start with the hardware you already own.' },
      { type: 'p', text: 'Restaurants across Nairobi — from single-outlet cafés to multi-branch groups — use ManiPOS to close the gap between what the till says and what the business actually earns.' },
      { type: 'h3', text: 'Explore ManiPOS features', link: '/#modules' },
      { type: 'h3', text: 'Read: POS system price in Kenya', link: '/blog/pos-system-price-kenya-restaurant-guide' },
      { type: 'cta', title: 'See ManiPOS in action', text: 'Book a personalised walkthrough with your menu and payment setup, or start a 14-day free trial.', primaryLabel: 'Request a demo', primaryHref: '/#signup', secondaryLabel: 'Start free trial', secondaryHref: '/#signup' }
    ]
  },
  {
    slug: 'restaurant-inventory-management-system-kenya',
    title: 'Restaurant Inventory Management System in Kenya: Stop Stock Loss and Protect Your Margins',
    metaTitle: 'Restaurant Inventory Management System in Kenya | Stop Stock Loss | ManiPOS',
    description:
      'How a restaurant inventory management system in Kenya stops stock loss, tracks food cost and saves margins — closing stock, usage tracking, recipe costing, suppliers and waste logs.',
    excerpt:
      'Food cost is usually the biggest silent leak in a Kenyan restaurant. Learn how an inventory management system shows you what is leaving the store — and what it should be costing you.',
    category: 'Inventory & Profit',
    keywords: ['inventory management system', 'restaurant inventory management system Kenya', 'food cost Kenya', 'restaurant stock control Nairobi'],
    publishedAt: '2026-12-27T11:00:00+03:00',
    readTime: '8 min read',
    accent: '#f97316',
    blocks: [
      { type: 'p', text: 'Ask a restaurant owner in Nairobi where their profit goes and they will often point to rent, staff or delivery commissions. Yet some of the biggest losses happen quietly inside the store: oil that finishes too fast, meat portions that creep larger, ingredients that expire at the back of the fridge, and purchases that never match sales.' },
      { type: 'p', text: 'An inventory management system for restaurants gives you visibility into every movement of stock — from supplier delivery to the plate served — so you can protect your food cost before it destroys your margin.' },
      { type: 'h2', text: 'Why food cost leaks in Kenyan restaurants' },
      { type: 'p', text: 'Most stock loss is not theft. It comes from a combination of small, unmeasured habits:' },
      { type: 'ul', items: [
        'No standard recipes: one cook uses more oil or rice than another, so food cost changes with every shift.',
        'Paper stock sheets: counts are done late, written on paper and never compared with purchases or sales.',
        'Untracked kitchen usage: staff take ingredients from the store without recording the request or the quantity.',
        'Waste without a log: burnt food, spoilage and staff meals disappear into “general kitchen use”.',
        'Supplier prices creeping up: without purchase history, price increases go unnoticed until margins have already dropped.'
      ] },
      { type: 'h2', text: 'What a restaurant inventory management system should do' },
      { type: 'p', text: 'A basic stock list is not enough. Look for these capabilities in ManiPOS Inventory and Store Operations:' },
      { type: 'h3', text: 'Recipes and menu costing' },
      { type: 'p', text: 'Link each menu item or sub-recipe (for example Jollof stew base or chapati dough) to ingredients and portion quantities. ManiPOS shows ingredients, recipe yield, plate cost and food cost percentage for every dish, so you know which items make money and which ones drag the menu down.' },
      { type: 'h3', text: 'Daily closing stock' },
      { type: 'p', text: 'Assign closing stock responsibilities to specific staff. They record remaining quantities at the end of service; once submitted, the system updates remaining stock across all items and can email the report to the admin. No more guessing what is left in the kitchen overnight.' },
      { type: 'h3', text: 'Usage tracker and restock' },
      { type: 'p', text: 'When kitchen staff withdraw ingredients, they log usage in the usage tracker and stock is deducted automatically. Supplier deliveries and refills increase stock and create a movement history, giving you an audit trail for every litre of oil and kilogram of rice.' },
      { type: 'h3', text: 'Purchase orders, suppliers and reorder templates' },
      { type: 'p', text: 'Raise purchase orders, duplicate a previous PO to a new date, and set recurring supplier reorder templates. Share orders with suppliers by email or WhatsApp, then receive stock against the PO so the system matches what you ordered, what arrived and what you paid.' },
      { type: 'h3', text: 'Waste logs and physical stock counts' },
      { type: 'p', text: 'Record spoilage, burnt dishes and staff meals so waste becomes a visible cost. Schedule physical counts and compare counted stock with system stock to find variances and fix the process that caused them.' },
      { type: 'h2', text: 'How to read your inventory numbers' },
      { type: 'p', text: 'Once stock movements are tracked, review these three numbers every week:' },
      { type: 'ul', items: [
        'Food cost %: ingredient cost of goods sold divided by food sales. A rise over two or three weeks is an early warning sign.',
        'Stock variance: difference between expected stock (opening + purchases − usage) and counted stock. Big gaps point to unrecorded usage, waste or portion drift.',
        'Waste %: waste cost divided by sales. Tracking it makes waste reduction measurable instead of a vague goal.'
      ] },
      { type: 'callout', title: 'Start with your top 20 ingredients', text: 'You do not need to count every toothpick on day one. Track the 20 ingredients that make up most of your food cost — oil, rice, proteins, flour, dairy and packaging — and you will see most of the leakage immediately.' },
      { type: 'h2', text: 'A 7-day plan to take control of stock' },
      { type: 'ol', items: [
        'Day 1–2: List your top ingredients and suppliers; enter current stock as your opening balance.',
        'Day 3–4: Build recipes for your 10 best-selling menu items and check their plate cost.',
        'Day 5: Start recording daily closing stock and kitchen usage for those items.',
        'Day 6: Log every waste item and supplier delivery against a purchase order.',
        'Day 7: Compare sales, usage and closing stock; calculate your food cost percentage and set a weekly target.'
      ] },
      { type: 'p', text: 'Restaurants that repeat this cycle usually find two or three big leaks in the first month — a portion that is too large, a supplier price that quietly rose, or packaging that is not recorded. Fixing those few items often pays for the software many times over.' },
      { type: 'h2', text: 'Frequently asked questions' },
      { type: 'h3', text: 'What is the difference between inventory management and stock taking?' },
      { type: 'p', text: 'Stock taking is a single count at a point in time. Inventory management is the ongoing process of tracking purchases, recipes, usage, transfers, waste and counts so you always know what stock should be on hand and why it changed.' },
      { type: 'h3', text: 'Do I need special hardware for restaurant inventory in Kenya?' },
      { type: 'p', text: 'No. ManiPOS inventory works in any browser on a computer, tablet or phone. Kitchen staff can log usage on a shared tablet while managers review stock levels and reports from anywhere.' },
      { type: 'h3', text: 'Can inventory be linked to POS sales?' },
      { type: 'p', text: 'Yes. When a menu item is sold on the POS or microsite, ManiPOS can deduct its recipe ingredients from stock, so your closing stock reflects both sales and recorded kitchen usage.' },
      { type: 'h3', text: 'Explore ManiPOS inventory and stock tools', link: '/#modules' },
      { type: 'cta', title: 'Get your food cost under control', text: 'Start a 14-day free trial and see how ManiPOS tracks recipes, closing stock, usage and supplier orders for your kitchen.', primaryLabel: 'Start free trial', primaryHref: '/#signup', secondaryLabel: 'Talk to us', secondaryHref: '/#signup' }
    ]
  },
  // ---- Scheduled for next week (auto-publish on their dates) ----
  {
    slug: 'mpesa-payments-restaurant-website-kenya',
    title: 'How to Accept M-Pesa Payments on Your Restaurant Website in Kenya',
    metaTitle: 'How to Accept M-Pesa Payments on Your Restaurant Website in Kenya | ManiPOS',
    description:
      'A practical guide to accepting M-Pesa payments on your restaurant website or online menu in Kenya — Paybill, Till, Send Money, STK push and online checkout options compared.',
    excerpt:
      'Should your restaurant website collect M-Pesa through your Paybill, a Till number, Send Money or an online checkout? Here is how each option works and which to choose.',
    category: 'Payments',
    keywords: ['M-Pesa payments restaurant website Kenya', 'accept M-Pesa online Kenya', 'restaurant online payments Kenya'],
    publishedAt: '2027-01-05T08:00:00+03:00',
    readTime: '6 min read',
    accent: '#10b981',
    blocks: [
      { type: 'p', text: 'Kenyan guests expect to pay by M-Pesa, including when they order from your website or QR menu. But “accepting M-Pesa online” can mean different things, and the option you choose affects how fast orders are confirmed and how much staff time you spend reconciling payments.' },
      { type: 'h2', text: 'Four ways to collect M-Pesa on your restaurant website' },
      { type: 'h3', text: '1. Paybill number and account number' },
      { type: 'p', text: 'The guest selects Paybill, enters your paybill and account number, then the amount. Your staff confirm the payment in the POS. This is familiar and low-cost, but each order needs manual verification unless you have an automated integration.' },
      { type: 'h3', text: '2. Till number (Buy Goods)' },
      { type: 'p', text: 'The guest uses Lipa na M-Pesa → Buy Goods and Services with your till number. It is simple for takeaway and small orders and works well shown on receipts and tables.' },
      { type: 'h3', text: '4. Send Money to your M-Pesa number' },
      { type: 'p', text: 'The guest sends the amount directly to your registered M-Pesa number and enters the confirmation code. It is easy to set up, but reconciliation relies on matching the code to the order.' },
      { type: 'h3', text: '4. Online checkout with automatic confirmation' },
      { type: 'p', text: 'A payment provider such as Paystack presents an online checkout for M-Pesa or card, and confirms the order automatically through a secure webhook once payment succeeds. Guests get instant confirmation and your staff do not chase codes.' },
      { type: 'h2', text: 'Which option should your restaurant offer?' },
      { type: 'p', text: 'Many restaurants offer more than one. A practical setup is: let guests choose “Pay online” for the fastest confirmation, “Paybill/Till/Send Money” for direct payment to your number, or “Pay on delivery” for riders and counter payment. ManiPOS lets each restaurant configure these options in its payment settings.' },
      { type: 'callout', title: 'Tip', text: 'Display your Paybill, Till or Send Money details clearly at checkout and ask the guest to enter the confirmation code so staff can match payments quickly.' },
      { type: 'h2', text: 'Getting started with ManiPOS' },
      { type: 'p', text: 'ManiPOS includes a restaurant microsite, QR menus and configurable payment options — direct M-Pesa or online checkout — so you can start taking orders and payments without building your own app.' },
      { type: 'cta', title: 'Ready to take online orders?', text: 'Start a 14-day free trial and configure your microsite payment options in minutes.', primaryLabel: 'Start free trial', primaryHref: '/#signup', secondaryLabel: 'See pricing', secondaryHref: '/#pricing' }
    ]
  },
  {
    slug: 'restaurant-staff-management-kenya-hr-guide',
    title: 'Restaurant Staff Management in Kenya: Leave, Salary Advances and HR Basics',
    metaTitle: 'Restaurant Staff Management in Kenya | Leave, Advances & HR | ManiPOS',
    description:
      'How Kenyan restaurants can manage staff leave, salary advances, loans, overtime, policies and staff records without paperwork — plus what to track in your POS and HR system.',
    excerpt:
      'Staff leave, salary advances and overtime requests do not have to live in WhatsApp messages and notebooks. Here is a simple HR workflow for Kenyan restaurants.',
    category: 'HR & Staff',
    keywords: ['restaurant staff management Kenya', 'hotel HR software Kenya', 'staff leave management Kenya'],
    publishedAt: '2027-01-07T08:00:00+03:00',
    readTime: '5 min read',
    accent: '#8b5cf6',
    blocks: [
      { type: 'p', text: 'Restaurant teams are shift-based and often large relative to the size of the business. Between leave requests, salary advances, overtime and shift swaps, managers can spend hours every week on admin — and still lose track of balances.' },
      { type: 'h2', text: 'What restaurant staff management needs to cover' },
      { type: 'ul', items: [
        'Leave: annual and sick leave balances, approval workflows and policies such as when a doctor’s note is required.',
        'Salary advances and loans: request, approval and balance tracking so staff get help without confusion at payroll.',
        'Overtime: capturing extra hours and approving them before payday.',
        'Staff records: roles, contacts, documents and expiry dates, hire dates and staff IDs.',
        'Policies: set leave days and loan eligibility per restaurant so everyone follows the same rules.'
      ] },
      { type: 'h2', text: 'How ManiPOS HR works' },
      { type: 'p', text: 'ManiPOS includes a staff self-service portal and an admin HR dashboard. Staff request leave, salary advances, loans or overtime from their phone; managers approve or decline with one click, and both the staff member and admin receive email notifications with a decision letter attached. Admins can also record offline or manual leave, edit staff profiles, upload photos and documents, track document expiry dates and print branded staff ID cards.' },
      { type: 'h2', text: 'Why it matters for the bottom line' },
      { type: 'p', text: 'Clear HR records reduce disputes, make payroll predictable, and keep your best people. When staff can see their leave balance and requests are answered quickly, morale improves and managers get their time back for the floor.' },
      { type: 'cta', title: 'Bring HR into your restaurant POS', text: 'ManiPOS Growth and Enterprise plans include staff roles, HR and self-service. Start a free trial today.', primaryLabel: 'Start free trial', primaryHref: '/#signup', secondaryLabel: 'Explore features', secondaryHref: '/#modules' }
    ]
  },
  {
    slug: 'increase-restaurant-profit-margins-nairobi-weekly-routine',
    title: 'How to Increase Restaurant Profit Margins in Nairobi: A Simple Weekly Routine',
    metaTitle: 'How to Increase Restaurant Profit Margins in Nairobi | Weekly Routine | ManiPOS',
    description:
      'A practical weekly routine for Nairobi restaurant owners to increase profit margins — control food cost, reduce waste, track channel commissions and use data from the POS.',
    excerpt:
      'You do not need a finance team to improve margins. This 30-minute weekly routine uses data you already have — sales, stock and channels — to find and fix profit leaks.',
    category: 'Profit & Growth',
    keywords: ['increase restaurant profit margins Nairobi', 'restaurant profitability Kenya', 'restaurant food cost Kenya'],
    publishedAt: '2027-01-09T08:00:00+03:00',
    readTime: '5 min read',
    accent: '#ef4444',
    blocks: [
      { type: 'p', text: 'Most Nairobi restaurant owners know their sales, but few know their margin by dish and channel. Improving profit does not require a big change — it requires a short, repeated routine that turns your POS data into decisions.' },
      { type: 'h2', text: 'The weekly margin ritual (30 minutes)' },
      { type: 'ol', items: [
        'Check food cost: look at your food cost percentage for the week. If it rose, compare stock usage against sales to find the ingredient or portion causing it.',
        'Review channel mix: compare margins on dine-in, microsite, Glovo, Uber Eats and Bolt Food after commissions. Promote the channels that pay best.',
        'Find your top and bottom sellers: check top-selling items and dishes with the weakest margin. Consider repricing, re-portioning or replacing the weakest ones.',
        'Look at waste: read the waste log and identify the top two causes. Change prep quantities or storage for next week.',
        'Follow up on guest feedback: read ratings and comments and fix one specific issue — wait time, a dish, or a process.',
        'Set one target for next week: for example, “reduce oil usage by 10%” or “increase microsite orders by 15%”.'
      ] },
      { type: 'h2', text: 'Tools that make the routine easy' },
      { type: 'p', text: 'ManiPOS brings sales, food cost, inventory, channel commissions and guest feedback into one dashboard — with a daily branded report emailed to you so you start each week with the numbers already in hand.' },
      { type: 'callout', title: 'Small changes compound', text: 'A 2% margin improvement on KSh 1,000,000 monthly sales is KSh 240,000 a year — often more than a full POS system costs.' },
      { type: 'cta', title: 'Start measuring your margin', text: 'Try ManiPOS free for 14 days and run your first weekly margin review next Monday.', primaryLabel: 'Start free trial', primaryHref: '/#signup', secondaryLabel: 'See pricing', secondaryHref: '/#pricing' }
    ]
  }
];

export function isPostPublished(post, now = new Date()) {
  if (!post || !post.publishedAt) return false;
  const t = new Date(post.publishedAt).getTime();
  return Number.isFinite(t) && t <= now.getTime();
}

export function getPublishedPosts(now = new Date()) {
  return BLOG_POSTS
    .filter((p) => isPostPublished(p, now))
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

export function getScheduledPosts(now = new Date()) {
  return BLOG_POSTS
    .filter((p) => !isPostPublished(p, now))
    .sort((a, b) => new Date(a.publishedAt) - new Date(b.publishedAt));
}

export function getPostBySlug(slug, now = new Date()) {
  const post = BLOG_POSTS.find((p) => p.slug === slug);
  if (!post || !isPostPublished(post, now)) return null;
  return post;
}

export function getAnyPostBySlug(slug) {
  return BLOG_POSTS.find((p) => p.slug === slug) || null;
}

export function formatPostDate(iso) {
  try {
    return new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return '';
  }
}
