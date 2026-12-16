/* =========================================================
   config.js — constants and shared app namespace
   ========================================================= */
window.CHO2 = window.CHO2 || {};

CHO2.KEY = 'cho2_inventory';
CHO2.SOON = 90;
CHO2.FONT_SIZES = ['xs', 'sm', 'md', 'lg', 'xl'];

/* current search query, shared across view re-renders */
CHO2.q = '';

/* current table sort, shared across view re-renders */
CHO2.sort = { key: '', dir: 1 };

/* current expiry status filter */
CHO2.expiryFilter = 'all';

/* current item type filter on the restock page */
CHO2.reorderType = 'all';

/* item currently being edited in the item views */
CHO2.editingId = null;

/* loaded stock-card data for the stock-card view */
CHO2.cardData = null;

/* rows per page in paginated lists */
CHO2.PAGE = 50;

/* current page per paginated view */
CHO2.page = { audit: 1, stockcard: 1 };

CHO2.PAGES = {
  dashboard: ['Dashboard', 'CHO II Inventory Overview'],
  medicines: ['Medicines', 'Manage medicine stock'],
  supplies: ['Medical Supplies', 'Manage medical supplies'],
  office: ['Office Supplies', 'Manage office supplies (paper, pens, ink, etc.)'],
  janitorial: ['Janitorial Supplies', 'Manage janitorial supplies (cleaners, soap, etc.)'],
  stockin: ['Stock In', 'Record items received'],
  stockout: ['Stock Out', 'Record items issued'],
  count: ['Physical Count', 'Reconcile counted stock against the system'],
  lowstock: ['Low Stock Alerts', 'Items at or below their reorder level'],
  reorder: ['Restock Suggestions', 'Suggested order quantities for low-stock items'],
  stockcard: ['Stock Card', 'Movement history for one item'],
  expiry: ['Expiration Monitoring', `Items expired or expiring within ${CHO2.SOON} days are flagged`],
  suppliers: ['Suppliers', 'Supplier directory'],
  reports: ['Reports', 'Summary and CSV export'],
  forms: ['Printable Forms', 'Generate RIS, physical count, and summary forms'],
  audit: ['Audit Trail', 'Latest 500 actions'],
  settings: ['Settings', 'Account, appearance, and accessibility'],
  profile: ['Settings', 'Account, appearance, and accessibility']
};
