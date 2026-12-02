// Domain model for the jewellery manufacturing BMS.
// All weights are integer milligrams (1 g = 1000 mg) to avoid float drift.

export type Role = "OWNER" | "MANAGER" | "STAFF" | "KARIGAR" | "CUSTOMER";

export type PhotoKind = "reference" | "design" | "progress" | "submission" | "jobwork" | "final" | "delivery";

export interface Photo {
  id: string;
  url: string;
  caption?: string;
  kind: PhotoKind;
  by: string;
  at: string;
}

/** System meaning behind a user-defined status label. Business logic only reads categories. */
export type OrderCategory = "NEW" | "ACTIVE" | "HOLD" | "READY" | "PARTIAL" | "DONE" | "CANCELLED";
export type WorkCategory = "ISSUED" | "ACTIVE" | "HOLD" | "SUBMITTED" | "REWORK" | "DONE";
export type JobCategory = "SENT" | "ACTIVE" | "HOLD" | "RETURNED";

export interface StatusOption<C extends string = string> {
  id: string;
  label: string;
  color: string;
  category: C;
}

export interface Stage {
  id: string;
  name: string;
  color: string;
  /** Who usually handles it: karigar at the bench, outside vendor, or in-house team. */
  handledBy: "ARTISAN" | "JOBWORK" | "INHOUSE";
}

export interface Vendor {
  id: string;
  name: string;
  phone: string;
  city: string;
  processes: string[];
}

/** Metal of an order, with the purities offered for it. */
export interface MetalOption {
  name: string;
  purities: string[];
}

/** Jewellery (rat-tail) barcode tag layout. All sizes in millimetres. */
export interface TagSettings {
  /** printable body length (both halves together) */
  bodyMm: number;
  /** body height */
  heightMm: number;
  /** thin tail beyond the body */
  tailMm: number;
  /** label printer page includes the tail (most rat-tail label stock) */
  pageIncludesTail: boolean;
  brand: string;
  priceLabel: string;
  taxNote: string;
  showPrice: boolean;
  showWeight: boolean;
  showPurity: boolean;
  showName: boolean;
}

export interface Permissions {
  [perm: string]: { MANAGER: boolean; STAFF: boolean };
}

export interface Settings {
  company: { name: string; tagline: string; address: string; phone: string; email: string; gstin: string };
  weightTolerancePct: number;
  stages: Stage[];
  orderStatuses: StatusOption<OrderCategory>[];
  workStatuses: StatusOption<WorkCategory>[];
  jobStatuses: StatusOption<JobCategory>[];
  categories: string[];
  metals: MetalOption[];
  processes: string[];
  vendors: Vendor[];
  /** optional: older demo data has none, the app falls back to defaults */
  tag?: TagSettings;
  /** sender mobile printed on address labels */
  shipperMobile?: string;
  /** sign people out after this long without using the app (live mode); missing = 15 min for office logins */
  autoLogout?: { minutes: number; karigars: boolean };
  permissions: Permissions;
}

export interface User {
  id: string;
  name: string;
  role: Role;
  title: string;
  phone: string;
  artisanId?: string;
  /** live mode: false = login disabled */
  active?: boolean;
  /** CUSTOMER logins: the customer they order for */
  customerId?: string;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  phone: string;
  city: string;
  /** street / building, used on address labels */
  address?: string;
  state?: string;
  pincode?: string;
  /** required on address labels */
  gstin?: string;
  email?: string;
  type: "Retail" | "Showroom" | "Wholesale";
  notes?: string;
  createdAt: string;
  /** customer portal: what the customer may see after signing in (the login itself is a CUSTOMER user) */
  portal?: { showStatus: boolean; feedback: boolean };
}

export type RequestStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED";

/** An order placed by a customer in the customer portal. The office accepts it (it becomes an order) or declines it. */
export interface OrderRequest {
  id: string;
  number: string;
  customerId: string;
  type: "PROJECT" | "PIECE";
  title: string;
  metal: string;
  /** date the customer would like it by (optional) */
  neededBy?: string;
  items: {
    name: string;
    category: string;
    purity: string;
    qty: number;
    size?: string;
    stones?: string;
    /** approximate weight, if the customer knows it */
    estWeightMg?: number;
    specs: string;
    photos: Photo[];
  }[];
  remarks: string;
  photos: Photo[];
  status: RequestStatus;
  createdAt: string;
  by: string;
  orderId?: string;
  decidedAt?: string;
  decidedBy?: string;
  /** reason when declined */
  reason?: string;
}

/** Customer feedback on an order (customer portal). */
export interface Feedback {
  id: string;
  customerId: string;
  orderId: string;
  /** 1–5 stars */
  rating: number;
  comment: string;
  at: string;
  by: string;
}

export interface Order {
  id: string;
  number: string;
  type: "PROJECT" | "PIECE";
  title: string;
  customerId: string;
  orderDate: string;
  dueDate: string;
  priority: "Normal" | "Urgent" | "VIP";
  /** Gold / Silver / Copper … (Settings → Masters → Metals) */
  metal: string;
  statusId: string;
  remarks: string;
  photos: Photo[];
  createdBy: string;
  createdAt: string;
}

export type PieceLocation = "OFFICE" | "ARTISAN" | "JOBWORK" | "READY" | "DELIVERED";

export interface Piece {
  id: string;
  code: string;
  orderId: string;
  name: string;
  category: string;
  purity: string;
  size?: string;
  qty: number;
  specs: string;
  stones?: string;
  estWeightMg: number;
  /** estimated value in rupees, used on challans */
  valueRs?: number;
  /** latest physically measured weight (moves along the workflow) */
  currentWeightMg?: number;
  finalWeightMg?: number;
  /** "less" weight deducted for tags (stones, beads…); net = gross − less */
  lessWeightMg?: number;
  stageId: string;
  location: PieceLocation;
  artisanId?: string;
  photos: Photo[];
  remarks: string;
  receivedAt: string;
  readyAt?: string;
  deliveredAt?: string;
}

export interface Artisan {
  id: string;
  code: string;
  name: string;
  phone: string;
  speciality: string;
  city: string;
  joinedAt: string;
  active: boolean;
  hue: number;
}

export interface WorkUpdate {
  id: string;
  at: string;
  by: string;
  percent: number;
  note: string;
  photos: Photo[];
}

export interface WorkOrder {
  id: string;
  number: string;
  pieceId: string;
  artisanId: string;
  stageId: string;
  statusId: string;
  issuedAt: string;
  dueDate: string;
  issuedWeightMg: number;
  instructions: string;
  remarks: string;
  updates: WorkUpdate[];
  submittedAt?: string;
  submittedWeightMg?: number;
  submissionPhotos: Photo[];
  submissionNote?: string;
  reviewedAt?: string;
  reviewNote?: string;
  /** the work was taken back from this karigar and given to another one */
  transfer?: { toArtisanId: string; toWoId: string; at: string; reason: string };
}

export interface JobWork {
  id: string;
  number: string;
  pieceId: string;
  vendorId: string;
  process: string;
  statusId: string;
  dispatchDate: string;
  /** when the dispatch was recorded (dispatchDate is user-entered) */
  sentAt: string;
  expectedDate: string;
  sentWeightMg: number;
  returnedAt?: string;
  returnedWeightMg?: number;
  charges?: number;
  remarks: string;
  returnRemarks?: string;
  photos: Photo[];
}

export interface Delivery {
  id: string;
  number: string;
  orderId: string;
  customerId: string;
  items: { pieceId: string; weightMg: number }[];
  date: string;
  mode: "Hand delivery" | "Courier" | "Showroom pickup";
  receivedBy: string;
  remarks: string;
  photos: Photo[];
}

/** Delivery / road challan: goods leaving the premises, with weight and value. */
export interface Challan {
  id: string;
  number: string;
  orderId: string;
  customerId: string;
  date: string;
  items: { pieceId: string; weightMg: number; valueRs: number }[];
  mode: "By hand" | "Road transport" | "Courier";
  vehicleNo?: string;
  transporter?: string;
  fromPlace: string;
  toPlace: string;
  remarks: string;
  createdBy: string;
}

export interface Activity {
  id: string;
  at: string;
  by: string;
  icon: "order" | "assign" | "submit" | "approve" | "rework" | "jobout" | "jobin" | "deliver" | "challan" | "status" | "photo" | "stage" | "note" | "ready";
  text: string;
  remarks?: string;
  orderId?: string;
  pieceId?: string;
  /** multi-piece events (deliveries) */
  pieceIds?: string[];
  artisanId?: string;
  weightMg?: number;
  photos?: Photo[];
}

export interface DB {
  version: number;
  seededAt: string;
  settings: Settings;
  users: User[];
  customers: Customer[];
  orders: Order[];
  pieces: Piece[];
  artisans: Artisan[];
  workOrders: WorkOrder[];
  jobWorks: JobWork[];
  deliveries: Delivery[];
  challans: Challan[];
  activity: Activity[];
  requests: OrderRequest[];
  feedback: Feedback[];
  counters: Record<string, number>;
}
