export type DrawingTool =
  | 'select'
  | 'ruler'
  | 'trendline'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'rect'
  | 'fib'
  | 'long'
  | 'short'
  | 'brush'
  | 'text';

export interface DrawingPoint {
  time: number; // Unix timestamp in seconds (can be interpolated in future whitespace)
  price: number;
}

export interface ChartDrawing {
  id: string;
  tool: Exclude<DrawingTool, 'select'>;
  color: string;
  points: DrawingPoint[];
  /** Optional text label for text callout tool */
  text?: string;
  /** Optional midline toggle for rectangle boxes */
  showMidline?: boolean;
}

export const DRAWING_COLORS = [
  { id: 'blue', hex: '#3B82F6', label: 'آبی' },
  { id: 'emerald', hex: '#10B981', label: 'سبز' },
  { id: 'rose', hex: '#F43F5E', label: 'قرمز' },
  { id: 'amber', hex: '#F59E0B', label: 'طلایی' },
  { id: 'purple', hex: '#A855F7', label: 'بنفش' },
  { id: 'slate', hex: '#E2E8F0', label: 'سفید / خاکستری' },
] as const;

export const FIB_LEVELS = [
  { ratio: 0, label: '0', color: '#94A3B8' },
  { ratio: 0.236, label: '0.236', color: '#F43F5E' },
  { ratio: 0.382, label: '0.382', color: '#F59E0B' },
  { ratio: 0.5, label: '0.5', color: '#10B981' },
  { ratio: 0.618, label: '0.618', color: '#06B6D4' },
  { ratio: 0.786, label: '0.786', color: '#3B82F6' },
  { ratio: 1, label: '1', color: '#94A3B8' },
] as const;

export const TOOL_LABELS: Record<DrawingTool, string> = {
  select: 'انتخاب / جابه‌جایی (Esc)',
  ruler: 'خط‌کش / رولر (درصد و کندل)',
  trendline: 'خط روند',
  ray: 'شعاع (ادامه‌دار)',
  hline: 'خط افقی (حمایت / مقاومت)',
  vline: 'خط عمودی (زمان)',
  rect: 'باکس / محدوده سفارش',
  fib: 'فیبوناچی اصلاحی',
  long: 'پوزیشن خرید (Long R:R)',
  short: 'پوزیشن فروش (Short R:R)',
  brush: 'قلم آزاد (Brush)',
  text: 'یادداشت متنی',
};
