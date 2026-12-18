'use client';

import React, { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  Upload,
  X,
  CheckCircle2,
  AlertTriangle,
  Download,
  Layers,
  ChevronDown,
  ChevronUp,
  Package,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { KiltItem, CategoryPriceSetting, SizeGroup, ItemStatus } from '../app/types';
import { getUkTimestamp } from '../lib/date-utils';

interface ExcelStockImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingItems: KiltItem[];
  pricingMatrix: CategoryPriceSetting[];
  currentUserName: string;
  getCategoryPrefix: (categoryName: string) => string;
  onImportItems: (newItems: KiltItem[]) => Promise<void>;
}

type FieldKey =
  | 'id'
  | 'name'
  | 'category'
  | 'sizeGroup'
  | 'tartanOrColour'
  | 'size'
  | 'waist'
  | 'length'
  | 'quantity'
  | 'hireRate'
  | 'depositAmount'
  | 'brandMake'
  | 'purchaseCost'
  | 'boxNumber'
  | 'conditionNotes';

interface SheetConfig {
  sheetName: string;
  included: boolean;
  headers: string[];
  rows: Record<string, unknown>[];
  defaultCategory: string;
  defaultSizeGroup: SizeGroup;
  treatAsBulkPool: boolean;
  mapping: Partial<Record<FieldKey, string>>;
  showMapping: boolean;
}

const FIELD_LABELS: { key: FieldKey; label: string; hint: string }[] = [
  { key: 'name', label: 'Item Name / Description', hint: 'Auto-built from Tartan + Category if blank' },
  { key: 'id', label: 'QR / Tag ID', hint: 'Auto-generated if blank' },
  { key: 'category', label: 'Category', hint: 'Uses sheet default if blank' },
  { key: 'sizeGroup', label: 'Adult / Kid', hint: 'Uses sheet default if blank' },
  { key: 'tartanOrColour', label: 'Tartan / Colour', hint: 'e.g. Royal Stewart, Black' },
  { key: 'size', label: 'Size', hint: 'e.g. 34" / 24", 42R, Size 9' },
  { key: 'waist', label: 'Waist (optional)', hint: 'Combined with Length if Size is blank' },
  { key: 'length', label: 'Length (optional)', hint: 'Combined with Waist if Size is blank' },
  { key: 'quantity', label: 'Quantity', hint: 'Expands into individual items (or bulk bin count)' },
  { key: 'hireRate', label: 'Hire Rate (£)', hint: 'Uses Pricing Matrix if blank' },
  { key: 'depositAmount', label: 'Deposit (£)', hint: 'Uses Pricing Matrix if blank' },
  { key: 'brandMake', label: 'Brand / Make', hint: 'Optional' },
  { key: 'purchaseCost', label: 'Purchase Cost (£)', hint: 'Optional' },
  { key: 'boxNumber', label: 'Box / Bin Number', hint: 'For Bulk Pool bins' },
  { key: 'conditionNotes', label: 'Notes / Condition', hint: 'Optional' },
];

const HEADER_ALIASES: Record<FieldKey, string[]> = {
  id: ['qr', 'qr code', 'qrcode', 'id', 'tag', 'tag id', 'sku', 'barcode', 'code', 'item id', 'ref'],
  name: ['name', 'item name', 'item', 'title', 'description', 'garment', 'product', 'product name'],
  category: ['category', 'type', 'garment type', 'section', 'cat'],
  sizeGroup: ['size group', 'sizegroup', 'demographic', 'adult/kid', 'adult / kid', 'group', 'age group'],
  tartanOrColour: ['tartan', 'colour', 'color', 'tartan / colour', 'tartan/colour', 'tartan or colour', 'pattern', 'finish'],
  size: ['size', 'chest', 'shoe size', 'measurements', 'fit', 'dimensions'],
  waist: ['waist', 'waist size'],
  length: ['length', 'drop', 'kilt length'],
  quantity: ['qty', 'quantity', 'count', 'stock', 'in stock', 'units', 'no', 'number'],
  hireRate: ['hire rate', 'hire', 'hire price', 'rate', 'price', 'rental'],
  depositAmount: ['deposit', 'security deposit', 'deposit amount', 'dep'],
  brandMake: ['brand', 'make', 'brand/make', 'maker', 'manufacturer', 'supplier'],
  purchaseCost: ['cost', 'purchase cost', 'wholesale', 'buy price', 'paid'],
  boxNumber: ['box', 'box number', 'box #', 'bin', 'bin number', 'location'],
  conditionNotes: ['notes', 'condition', 'condition notes', 'comments', 'remarks'],
};

function inferCategoryFromSheetName(sheetName: string, pricingMatrix: CategoryPriceSetting[]): string {
  const lower = sheetName.trim().toLowerCase();
  const exact = pricingMatrix.find(p => p.category.toLowerCase() === lower);
  if (exact) return exact.category;

  if (lower.includes('kilt') && lower.includes('pin')) return 'Kilt Pins';
  if (lower.includes('kilt')) return 'Kilts';
  if (lower.includes('jacket') || lower.includes('charlie') || lower.includes('argyll') || lower.includes('tweed')) return 'Jackets';
  if (lower.includes('sporran')) return 'Sporrans';
  if (lower.includes('brogue') || lower.includes('shoe')) return 'Ghillie Brogues';
  if (lower.includes('waistcoat') || lower.includes('vest')) return 'Waistcoats';
  if (lower.includes('shirt')) return 'Shirts';
  if (lower.includes('sgian') || lower.includes('knife')) return 'Sgian-dubh (Knife)';
  if (lower.includes('flash')) return lower.includes('tartan') ? 'TARTAN FLASHES' : 'FLASHES PLAIN';
  if (lower.includes('tie')) return lower.includes('tartan') ? 'TIES TARTAN' : 'TIES PLAIN';
  if (lower.includes('sock') || lower.includes('hose')) return 'Kilt Hose / Socks';
  if (lower.includes('belt')) return 'Belts & Buckles';
  if (lower.includes('plaid')) return 'Fly Plaids & Brooches';
  if (lower.includes('hanger')) return 'Bespoke Kilt Hangers';
  if (lower.includes('bag')) return 'Outfit Suit Bags';

  const partial = pricingMatrix.find(p => lower.includes(p.category.toLowerCase()) || p.category.toLowerCase().includes(lower));
  if (partial) return partial.category;

  return sheetName.trim() || 'Kilts';
}

function inferSizeGroupFromText(text: string): SizeGroup {
  const lower = text.toLowerCase();
  if (/\b(kid|kids|child|children|boy|boys|youth|junior|age\s*\d+)\b/i.test(lower)) {
    return 'Kid';
  }
  return 'Adult';
}

function autoMapHeaders(headers: string[]): Partial<Record<FieldKey, string>> {
  const mapping: Partial<Record<FieldKey, string>> = {};
  const usedHeaders = new Set<string>();

  (Object.keys(HEADER_ALIASES) as FieldKey[]).forEach(field => {
    const aliases = HEADER_ALIASES[field];
    // Exact match first
    const exact = headers.find(h => !usedHeaders.has(h) && aliases.includes(h.trim().toLowerCase()));
    if (exact) {
      mapping[field] = exact;
      usedHeaders.add(exact);
      return;
    }
    // Partial match second
    const partial = headers.find(h => {
      if (usedHeaders.has(h)) return false;
      const hl = h.trim().toLowerCase();
      return aliases.some(a => hl === a || hl.includes(a));
    });
    if (partial) {
      mapping[field] = partial;
      usedHeaders.add(partial);
    }
  });

  return mapping;
}

function parseSheetWithSmartHeader(worksheet: XLSX.WorkSheet): { headers: string[]; rows: Record<string, unknown>[] } {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
  if (!matrix || matrix.length === 0) return { headers: [], rows: [] };

  const allAliases = new Set(Object.values(HEADER_ALIASES).flat());
  let bestRowIdx = 0;
  let bestScore = -1;

  for (let r = 0; r < Math.min(10, matrix.length); r++) {
    const row = matrix[r] || [];
    const nonEmpty = row.filter(c => String(c ?? '').trim() !== '');
    if (nonEmpty.length === 0) continue;

    let score = 0;
    nonEmpty.forEach(cell => {
      const val = String(cell).trim().toLowerCase();
      if (allAliases.has(val)) score += 3;
      else if (Array.from(allAliases).some(a => val.includes(a))) score += 1;
    });

    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
    }
  }

  const rawHeaders = (matrix[bestRowIdx] || []).map((c, idx) => {
    const trimmed = String(c ?? '').trim();
    return trimmed || `Column ${idx + 1}`;
  });

  // Deduplicate header names if a sheet has repeated column headers
  const seen = new Map<string, number>();
  const headers = rawHeaders.map(h => {
    const count = seen.get(h) || 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h} (${count + 1})`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = bestRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const hasValue = row.some(c => String(c ?? '').trim() !== '');
    if (!hasValue) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = row[idx] ?? '';
    });
    rows.push(obj);
  }

  return { headers, rows };
}

function parseMoney(val: unknown): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const cleaned = String(val ?? '').replace(/[£$,\s]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

export default function ExcelStockImportModal({
  isOpen,
  onClose,
  existingItems,
  pricingMatrix,
  currentUserName,
  getCategoryPrefix,
  onImportItems,
}: ExcelStockImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string>('');
  const [sheets, setSheets] = useState<SheetConfig[]>([]);
  const [parseError, setParseError] = useState<string>('');
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);

  const handleFileSelected = async (file: File) => {
    setParseError('');
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const parsedSheets: SheetConfig[] = [];

      workbook.SheetNames.forEach(sheetName => {
        const ws = workbook.Sheets[sheetName];
        if (!ws) return;
        const { headers, rows } = parseSheetWithSmartHeader(ws);
        if (rows.length === 0) return;

        const defaultCategory = inferCategoryFromSheetName(sheetName, pricingMatrix);
        const defaultSizeGroup = inferSizeGroupFromText(sheetName);
        const lowerCat = defaultCategory.toLowerCase();
        const isTypicallyBulk =
          lowerCat.includes('pin') ||
          lowerCat.includes('flash') ||
          lowerCat.includes('tie') ||
          lowerCat.includes('sgian') ||
          lowerCat.includes('hanger') ||
          lowerCat.includes('bag');

        parsedSheets.push({
          sheetName,
          included: true,
          headers,
          rows,
          defaultCategory,
          defaultSizeGroup,
          treatAsBulkPool: isTypicallyBulk,
          mapping: autoMapHeaders(headers),
          showMapping: false,
        });
      });

      if (parsedSheets.length === 0) {
        setParseError('No non-empty data rows were found in this workbook.');
        setSheets([]);
        return;
      }

      setFileName(file.name);
      setSheets(parsedSheets);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to read Excel file';
      setParseError(`Could not parse file: ${msg}`);
    }
  };

  const handleDownloadSampleTemplate = () => {
    const wb = XLSX.utils.book_new();
    const kiltsSheet = XLSX.utils.json_to_sheet([
      { QR: '', Name: 'Royal Stewart 8-Yard Kilt', Tartan: 'Royal Stewart', Waist: '34"', Length: '24"', Qty: 2, Make: 'Lochcarron', 'Hire Rate': 55, Deposit: 50 },
      { QR: '', Name: 'Black Watch Heavyweight Kilt', Tartan: 'Black Watch', Waist: '36"', Length: '24"', Qty: 1, Make: 'House of Edgar', 'Hire Rate': 55, Deposit: 50 },
    ]);
    const jacketsSheet = XLSX.utils.json_to_sheet([
      { QR: '', Name: 'Prince Charlie Jacket & Waistcoat', Colour: 'Midnight Black', Size: '42R', Qty: 2, 'Hire Rate': 45, Deposit: 40 },
    ]);
    const kidsSheet = XLSX.utils.json_to_sheet([
      { QR: '', Name: 'Kids Royal Stewart Kilt', Tartan: 'Royal Stewart', Size: 'Age 8-10', Qty: 2, 'Hire Rate': 30, Deposit: 25 },
    ]);
    XLSX.utils.book_append_sheet(wb, kiltsSheet, 'Kilts');
    XLSX.utils.book_append_sheet(wb, jacketsSheet, 'Jackets');
    XLSX.utils.book_append_sheet(wb, kidsSheet, 'Kids Kilts');
    XLSX.writeFile(wb, 'Highland_Kilt_Hire_Stock_Template.xlsx');
  };

  // Build preview items with collision-free QR IDs
  const previewItems = useMemo(() => {
    const now = getUkTimestamp();
    const usedIds = new Set(existingItems.map(i => i.id.toUpperCase()));
    const prefixCounters = new Map<string, number>();

    const getNextId = (prefix: string, sizeGroup: SizeGroup, isBulk: boolean): string => {
      const sizeTag = sizeGroup === 'Kid' ? '-KID' : '';
      const fullPrefix = isBulk ? `BIN-${prefix}${sizeTag}-B1-` : `${prefix}${sizeTag}-`;

      if (!prefixCounters.has(fullPrefix)) {
        let highest = 1000;
        usedIds.forEach(code => {
          if (code.startsWith(fullPrefix)) {
            const numPart = parseInt(code.slice(fullPrefix.length), 10);
            if (!isNaN(numPart) && numPart > highest) highest = numPart;
          }
        });
        prefixCounters.set(fullPrefix, highest);
      }

      let nextNum = (prefixCounters.get(fullPrefix) || 1000) + 1;
      let candidate = `${fullPrefix}${nextNum}`;
      while (usedIds.has(candidate.toUpperCase())) {
        nextNum++;
        candidate = `${fullPrefix}${nextNum}`;
      }
      prefixCounters.set(fullPrefix, nextNum);
      usedIds.add(candidate.toUpperCase());
      return candidate;
    };

    const result: { item: KiltItem; sheetName: string }[] = [];

    sheets
      .filter(s => s.included)
      .forEach(sheet => {
        const m = sheet.mapping;

        sheet.rows.forEach(row => {
          const getVal = (field: FieldKey): string => {
            const col = m[field];
            if (!col) return '';
            return String(row[col] ?? '').trim();
          };

          const rawCategory = getVal('category') || sheet.defaultCategory;
          const rawSizeGroupText = getVal('sizeGroup') || `${sheet.sheetName} ${getVal('name')} ${getVal('size')}`;
          const sizeGroup: SizeGroup = getVal('sizeGroup')
            ? (/kid|child|boy|youth|junior/i.test(getVal('sizeGroup')) ? 'Kid' : 'Adult')
            : sheet.defaultSizeGroup === 'Kid'
            ? 'Kid'
            : inferSizeGroupFromText(rawSizeGroupText);

          const tartanOrColour = getVal('tartanOrColour') || 'Standard';
          const waistVal = getVal('waist');
          const lengthVal = getVal('length');
          const combinedWaistLength =
            waistVal && lengthVal ? `W${waistVal} / L${lengthVal}` : waistVal ? `Waist ${waistVal}` : lengthVal ? `Length ${lengthVal}` : '';
          const sizeVal = getVal('size') || combinedWaistLength || (sheet.treatAsBulkPool ? 'One Size / Bulk Pool' : 'Standard');

          const rawName = getVal('name') || `${tartanOrColour !== 'Standard' ? `${tartanOrColour} ` : ''}${rawCategory}`.trim();
          const brandMake = getVal('brandMake') || 'Highland Craftsmen';
          const conditionNotes = getVal('conditionNotes');
          const boxNumber = getVal('boxNumber') || 'Box 1';
          const purchaseCost = m.purchaseCost ? parseMoney(row[m.purchaseCost]) : 0;

          const priceEntry = pricingMatrix.find(p => p.category.toLowerCase() === rawCategory.toLowerCase());
          const defaultHire = sizeGroup === 'Kid' ? (priceEntry?.kidHireRate ?? 25) : (priceEntry?.adultHireRate ?? 35);
          const defaultDep = sizeGroup === 'Kid' ? (priceEntry?.kidDeposit ?? 20) : (priceEntry?.adultDeposit ?? 30);

          const hireRate = m.hireRate && parseMoney(row[m.hireRate]) > 0 ? parseMoney(row[m.hireRate]) : defaultHire;
          const depositAmount = m.depositAmount && parseMoney(row[m.depositAmount]) > 0 ? parseMoney(row[m.depositAmount]) : defaultDep;

          const rawQty = m.quantity ? parseInt(String(row[m.quantity] ?? '1').replace(/[^\d]/g, ''), 10) : 1;
          const qty = !isNaN(rawQty) && rawQty > 0 ? Math.min(rawQty, 500) : 1;

          const explicitId = getVal('id');
          const prefix = getCategoryPrefix(rawCategory);

          if (sheet.treatAsBulkPool) {
            const binId = explicitId && !usedIds.has(explicitId.toUpperCase())
              ? (usedIds.add(explicitId.toUpperCase()), explicitId)
              : getNextId(prefix, sizeGroup, true);

            result.push({
              sheetName: sheet.sheetName,
              item: {
                id: binId,
                name: rawName.startsWith('Box') ? rawName : `${boxNumber}: ${rawName}`,
                category: rawCategory,
                sizeGroup,
                tartanOrColour,
                size: sizeVal,
                brandMake,
                hireRate,
                depositAmount,
                ...(purchaseCost > 0 ? { purchaseCost } : {}),
                ...(conditionNotes ? { conditionNotes } : {}),
                status: 'AVAILABLE' as ItemStatus,
                isBulkPool: true,
                boxNumber,
                bulkTotal: qty,
                bulkQuantity: qty,
                registeredAt: now,
                registeredByStaff: currentUserName,
              },
            });
          } else {
            for (let copy = 0; copy < qty; copy++) {
              const itemId = copy === 0 && explicitId && !usedIds.has(explicitId.toUpperCase())
                ? (usedIds.add(explicitId.toUpperCase()), explicitId)
                : getNextId(prefix, sizeGroup, false);

              result.push({
                sheetName: sheet.sheetName,
                item: {
                  id: itemId,
                  name: rawName,
                  category: rawCategory,
                  sizeGroup,
                  tartanOrColour,
                  size: sizeVal,
                  brandMake,
                  hireRate,
                  depositAmount,
                  ...(purchaseCost > 0 ? { purchaseCost } : {}),
                  ...(conditionNotes ? { conditionNotes } : {}),
                  status: 'AVAILABLE' as ItemStatus,
                  registeredAt: now,
                  registeredByStaff: currentUserName,
                },
              });
            }
          }
        });
      });

    return result;
  }, [sheets, existingItems, pricingMatrix, currentUserName, getCategoryPrefix]);

  const handleConfirmImport = async () => {
    if (previewItems.length === 0 || isImporting) return;
    setIsImporting(true);
    setImportProgress({ done: 0, total: previewItems.length });
    try {
      const itemsToSave = previewItems.map(p => p.item);
      // Batch progress updates cleanly via parent handler
      const chunkSize = 25;
      for (let i = 0; i < itemsToSave.length; i += chunkSize) {
        const chunk = itemsToSave.slice(i, i + chunkSize);
        await onImportItems(chunk);
        setImportProgress({ done: Math.min(itemsToSave.length, i + chunk.length), total: itemsToSave.length });
      }
      onClose();
    } finally {
      setIsImporting(false);
      setImportProgress(null);
    }
  };

  if (!isOpen) return null;

  const updateSheet = (idx: number, patch: Partial<SheetConfig>) => {
    setSheets(prev => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  return (
    <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold tracking-tight">
                Import Multi-Sheet Excel Stock (.xlsx / .xls / .csv)
              </h3>
              <p className="text-xs text-slate-300">
                Reads every tab in your workbook, auto-maps columns &amp; pricing, and generates QR IDs automatically.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadSampleTemplate}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" /> Sample Excel
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-slate-50/70">
          {/* File Upload Dropzone */}
          <div
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleFileSelected(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-emerald-300 hover:border-emerald-500 bg-white rounded-2xl p-6 text-center cursor-pointer transition shadow-2xs"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) handleFileSelected(f);
              }}
            />
            <Upload className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
            {fileName ? (
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-slate-900">
                  Loaded: <span className="text-emerald-700">{fileName}</span>
                </p>
                <p className="text-xs text-slate-500">
                  {sheets.length} sheet(s) detected • Click or drag another file to replace
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-slate-900">
                  Drop Margaret&apos;s Excel workbook here, or click to browse
                </p>
                <p className="text-xs text-slate-500">
                  Supports multi-tab .xlsx, .xls, and .csv files — all sheets are parsed at once
                </p>
              </div>
            )}
          </div>

          {parseError && (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-3 text-rose-800 text-xs font-bold">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Detected Sheets Configuration */}
          {sheets.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-amber-600" /> Detected Excel Sheets ({sheets.filter(s => s.included).length} of {sheets.length} selected)
                </h4>
                <span className="text-xs font-bold text-emerald-700">
                  Total Ready: {previewItems.length} stock record(s)
                </span>
              </div>

              <div className="space-y-2.5">
                {sheets.map((sheet, idx) => (
                  <div
                    key={sheet.sheetName}
                    className={`bg-white border rounded-2xl p-4 transition ${
                      sheet.included ? 'border-slate-200 shadow-2xs' : 'border-slate-200/60 opacity-60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sheet.included}
                          onChange={e => updateSheet(idx, { included: e.target.checked })}
                          className="w-4 h-4 rounded accent-emerald-600"
                        />
                        <span className="text-sm font-extrabold text-slate-900">{sheet.sheetName}</span>
                        <span className="px-2 py-0.5 text-[11px] font-bold bg-slate-100 text-slate-700 rounded-lg">
                          {sheet.rows.length} row(s)
                        </span>
                      </label>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold text-slate-500">Category:</span>
                          <input
                            type="text"
                            value={sheet.defaultCategory}
                            onChange={e => updateSheet(idx, { defaultCategory: e.target.value })}
                            className="px-2.5 py-1 text-xs font-bold border border-slate-300 rounded-lg bg-slate-50 w-36"
                          />
                        </div>

                        <select
                          value={sheet.defaultSizeGroup}
                          onChange={e => updateSheet(idx, { defaultSizeGroup: e.target.value as SizeGroup })}
                          className="px-2.5 py-1 text-xs font-bold border border-slate-300 rounded-lg bg-slate-50"
                        >
                          <option value="Adult">Adult</option>
                          <option value="Kid">Kid</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => updateSheet(idx, { treatAsBulkPool: !sheet.treatAsBulkPool })}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border flex items-center gap-1 transition cursor-pointer ${
                            sheet.treatAsBulkPool
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-amber-50 text-amber-800 border-amber-300'
                          }`}
                          title="Toggle between individual QR garments (expands Qty) vs Bulk Box Bin pool"
                        >
                          <Package className="w-3 h-3" />
                          {sheet.treatAsBulkPool ? 'Bulk Box Bin' : 'Individual QRs'}
                        </button>

                        <button
                          type="button"
                          onClick={() => updateSheet(idx, { showMapping: !sheet.showMapping })}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 cursor-pointer"
                        >
                          Columns {sheet.showMapping ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>

                    {sheet.showMapping && (
                      <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                        {FIELD_LABELS.map(f => (
                          <div key={f.key} className="space-y-0.5">
                            <label className="text-[11px] font-bold text-slate-700 block">{f.label}</label>
                            <select
                              value={sheet.mapping[f.key] || ''}
                              onChange={e =>
                                updateSheet(idx, {
                                  mapping: { ...sheet.mapping, [f.key]: e.target.value || undefined },
                                })
                              }
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                            >
                              <option value="">— Auto / None —</option>
                              {sheet.headers.map(h => (
                                <option key={h} value={h}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Preview Table */}
          {previewItems.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
              <div className="px-4 py-3 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-600" />
                  Import Preview (showing {Math.min(50, previewItems.length)} of {previewItems.length} items)
                </span>
                <span className="text-[11px] text-slate-500 font-semibold">
                  Missing QR IDs &amp; prices are auto-filled from your Pricing Matrix
                </span>
              </div>
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Sheet</th>
                      <th className="px-3 py-2">QR / ID</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Group</th>
                      <th className="px-3 py-2">Tartan / Colour</th>
                      <th className="px-3 py-2">Size</th>
                      <th className="px-3 py-2">Qty</th>
                      <th className="px-3 py-2">Hire / Dep</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewItems.slice(0, 50).map(({ item, sheetName }, i) => (
                      <tr key={`${item.id}-${i}`} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 text-[11px] font-semibold text-slate-500">{sheetName}</td>
                        <td className="px-3 py-1.5 font-mono font-bold text-amber-800">{item.id}</td>
                        <td className="px-3 py-1.5 font-bold text-slate-900">{item.name}</td>
                        <td className="px-3 py-1.5 text-slate-700">{item.category}</td>
                        <td className="px-3 py-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${item.sizeGroup === 'Kid' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}`}>
                            {item.sizeGroup}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-slate-700">{item.tartanOrColour}</td>
                        <td className="px-3 py-1.5 text-slate-700">{item.size}</td>
                        <td className="px-3 py-1.5 font-bold">{item.isBulkPool ? `${item.bulkTotal} (Bin)` : '1'}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-800">£{item.hireRate} / £{item.depositAmount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 font-semibold">
            {importProgress
              ? `Saving to Cloud Firestore: ${importProgress.done} / ${importProgress.total}...`
              : previewItems.length > 0
              ? `Ready to add ${previewItems.length} item(s) to Master Stock Catalog.`
              : 'Upload an Excel (.xlsx / .xls / .csv) file to preview and import.'}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={previewItems.length === 0 || isImporting}
              onClick={handleConfirmImport}
              className="px-5 py-2.5 rounded-xl text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm flex items-center gap-2 transition cursor-pointer"
            >
              {isImporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Importing...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Import {previewItems.length} Item(s) to Stock
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
