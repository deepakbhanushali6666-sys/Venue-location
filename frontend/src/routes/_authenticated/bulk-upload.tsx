import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { readSheet } from "read-excel-file/browser";
import { supabase } from "@/integrations/supabase/client";
import { createXlsxTemplate } from "@/lib/xlsx-template";
import { useRoles } from "@/hooks/useAuth";
import {
  importAdminVenues,
  listAmenities,
  listCategories,
  listLocations,
  listPurposes,
  type AdminVenueImportResult,
  type AdminVenueImportRow,
  type AmenityRecord,
  type CategoryRecord,
  type LocationRecord,
  type PurposeRecord,
} from "@/lib/api";

export const Route = createFileRoute("/_authenticated/bulk-upload")({
  head: () => ({
    meta: [
      { title: "Excel Venue Upload | VENUES LOCATION" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: BulkUploadPage,
});

const HEADERS = [
  "Owner Name",
  "Owner Mobile",
  "Owner Email",
  "Venue Name*",
  "State*",
  "City*",
  "Area",
  "PIN Code",
  "Listing Purpose(s)*",
  "Venue Category*",
  "Venue Subcategories",
  "Film Category",
  "Film Subcategories",
  "Address*",
  "GST Number",
  "Description",
  "Amenities",
  "Booking Purposes",
  "Booking Restrictions",
];
const HEADER_KEY = (value: string) => value.trim().replace(/\*$/, "").toLowerCase();
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 1000;
const LISTING_PURPOSES = ["Venue Bookings", "Film Shooting Locations"];
const BOOKING_RESTRICTIONS = [
  "No night shoots",
  "No alcohol",
  "No loud music",
  "No weddings",
  "No parties",
  "No overnight stay",
  "No large crews",
  "Other restrictions",
];

type PreviewRow = {
  excelRow: number;
  venueName: string;
  ownerName: string;
  city: string;
  state: string;
  errors: string[];
  payload?: AdminVenueImportRow;
  result?: AdminVenueImportResult;
};

function cellText(value: unknown) {
  return value == null
    ? ""
    : value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).trim();
}

function listValue(value: string) {
  return [
    ...new Set(
      value
        .split(/[,;\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

function matchByName<T extends { name: string }>(rows: T[], name: string) {
  return rows.find(
    (row) => row.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
  );
}

function validateWorkbookRow(
  cells: string[],
  headerIndexes: Map<string, number>,
  excelRow: number,
  metadata: {
    venueCategories: CategoryRecord[];
    filmCategories: CategoryRecord[];
    amenities: AmenityRecord[];
    locations: LocationRecord[];
    purposes: PurposeRecord[];
  },
): PreviewRow {
  const get = (header: string) => cells[headerIndexes.get(HEADER_KEY(header)) ?? -1] ?? "";
  const errors: string[] = [];
  const ownerName = get("Owner Name*");
  const ownerMobile = get("Owner Mobile*");
  const ownerEmail = get("Owner Email*");
  const venueName = get("Venue Name*");
  const stateName = get("State*");
  const cityName = get("City*");
  const address = get("Address*");
  const purposes = listValue(get("Listing Purpose(s)*"));
  const venueCategoryName = get("Venue Category*");
  const venueSubcategoryNames = listValue(get("Venue Subcategories"));
  const filmCategoryName = get("Film Category");
  const filmSubcategoryNames = listValue(get("Film Subcategories"));
  const amenityNames = listValue(get("Amenities"));
  const bookingPurposes = listValue(get("Booking Purposes"));
  const bookingRestrictions = listValue(get("Booking Restrictions"));
  const includesVenue = purposes.some((item) => item.toLowerCase() === "venue bookings");
  const includesFilm = purposes.some((item) => item.toLowerCase() === "film shooting locations");
  const filmOnly = includesFilm && !includesVenue;
  const venueAndFilm = includesVenue && includesFilm;
  const categoryChoices = filmOnly ? metadata.filmCategories : metadata.venueCategories;
  const category = matchByName(categoryChoices, venueCategoryName);
  const filmCategory = filmOnly
    ? category
    : venueAndFilm
      ? matchByName(metadata.filmCategories, filmCategoryName)
      : undefined;
  const state = matchByName(
    metadata.locations.filter((item) => item.kind === "state"),
    stateName,
  );
  const city = matchByName(
    metadata.locations.filter((item) => item.kind === "city" && item.state_id === state?.id),
    cityName,
  );
  const errorsForList = (label: string, values: string[], allowed: string[]) => {
    const invalid = values.filter(
      (value) => !allowed.some((item) => item.toLowerCase() === value.toLowerCase()),
    );
    if (invalid.length)
      errors.push(`${label}: unknown value${invalid.length > 1 ? "s" : ""} ${invalid.join(", ")}`);
  };

  if (ownerName && (ownerName.length < 2 || ownerName.length > 80))
    errors.push("Owner Name must be 2–80 characters when provided");
  if (ownerMobile && !/^[0-9+\s-]{8,15}$/.test(ownerMobile))
    errors.push("Owner Mobile must be a valid 8–15 digit phone number");
  if (ownerEmail && (ownerEmail.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)))
    errors.push("Owner Email is invalid");
  if (venueName.length < 2 || venueName.length > 120)
    errors.push("Venue Name must be 2–120 characters");
  if (!state) errors.push("State must match a state in the reference sheet");
  if (!city) errors.push("City must belong to the selected State");
  if (get("Area").length > 120) errors.push("Area must be at most 120 characters");
  if (get("PIN Code") && !/^[1-9][0-9]{5}$/.test(get("PIN Code")))
    errors.push("PIN Code must be a 6-digit Indian PIN");
  if (!purposes.length || purposes.length > 2)
    errors.push("Select Venue Bookings and/or Film Shooting Locations");
  errorsForList("Listing Purpose(s)", purposes, LISTING_PURPOSES);
  if (!category) errors.push(`Category must match a ${filmOnly ? "film" : "venue"} category`);
  if (venueAndFilm && !filmCategory)
    errors.push("Film Category is required when both listing purposes are selected");
  if (category)
    errorsForList(
      "Venue Subcategories",
      venueSubcategoryNames,
      category.subcategories.map((item) => item.name),
    );
  if (filmCategory)
    errorsForList(
      "Film Subcategories",
      filmSubcategoryNames,
      filmCategory.subcategories.map((item) => item.name),
    );
  if (address.length < 5 || address.length > 240) errors.push("Address must be 5–240 characters");
  if (get("GST Number").length > 20) errors.push("GST Number must be at most 20 characters");
  if (get("Description").length > 600) errors.push("Description must be at most 600 characters");
  errorsForList(
    "Amenities",
    amenityNames,
    metadata.amenities.map((item) => item.name),
  );
  errorsForList(
    "Booking Purposes",
    bookingPurposes,
    metadata.purposes.map((item) => item.name),
  );
  errorsForList("Booking Restrictions", bookingRestrictions, BOOKING_RESTRICTIONS);

  const normalizedListingPurposes = purposes
    .map((item) => LISTING_PURPOSES.find((purpose) => purpose.toLowerCase() === item.toLowerCase()))
    .filter((item): item is string => Boolean(item));
  const resolvedAmenities = amenityNames
    .map((name) => matchByName(metadata.amenities, name)?.name)
    .filter((item): item is string => Boolean(item));
  const resolvedBookingPurposes = bookingPurposes
    .map((name) => matchByName(metadata.purposes, name)?.name)
    .filter((item): item is string => Boolean(item));
  const payload: AdminVenueImportRow = {
    ...(ownerName ? { owner_contact_name: ownerName } : {}),
    ...(ownerMobile ? { owner_contact_mobile: ownerMobile } : {}),
    ...(ownerEmail ? { owner_contact_email: ownerEmail } : {}),
    name: venueName,
    city: cityName,
    state: stateName,
    area: get("Area"),
    pincode: get("PIN Code"),
    suitable_for: normalizedListingPurposes,
    category: category?.slug ?? "",
    subcategory: venueSubcategoryNames.map(
      (name) => matchByName(category?.subcategories ?? [], name)?.name ?? name,
    ),
    ...(filmCategory ? { film_category: filmCategory.slug } : {}),
    film_subcategory: filmSubcategoryNames.map(
      (name) => matchByName(filmCategory?.subcategories ?? [], name)?.name ?? name,
    ),
    address,
    gst_number: get("GST Number"),
    description: get("Description"),
    amenities: resolvedAmenities,
    booking_purposes: resolvedBookingPurposes,
    booking_restrictions: BOOKING_RESTRICTIONS.filter((item) =>
      bookingRestrictions.some((selected) => selected.toLowerCase() === item.toLowerCase()),
    ),
  };
  return {
    excelRow,
    venueName,
    ownerName,
    city: cityName,
    state: stateName,
    errors,
    ...(errors.length ? {} : { payload }),
  };
}

function BulkUploadPage() {
  const [userId, setUserId] = useState<string>();
  const [checked, setChecked] = useState(false);
  const { isAdmin, isExcelUploader, loaded: rolesLoaded } = useRoles(userId);
  const canUpload = isAdmin || isExcelUploader;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [venueCategories, setVenueCategories] = useState<CategoryRecord[]>([]);
  const [filmCategories, setFilmCategories] = useState<CategoryRecord[]>([]);
  const [amenities, setAmenities] = useState<AmenityRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [purposes, setPurposes] = useState<PurposeRecord[]>([]);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [lastBatch, setLastBatch] = useState<{
    id: string;
    status: string;
    imported: number;
    total: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUserId(data.user?.id);
      setChecked(true);
    });
  }, []);

  useEffect(() => {
    if (!rolesLoaded) return;
    if (!canUpload) {
      setLoading(false);
      return;
    }
    Promise.all([
      listCategories("venue"),
      listCategories("film"),
      listAmenities(),
      listLocations(),
      listPurposes(),
    ])
      .then(([venueData, filmData, amenityData, locationData, purposeData]) => {
        setVenueCategories(venueData.categories);
        setFilmCategories(filmData.categories);
        setAmenities(amenityData.amenities);
        setLocations(locationData.locations);
        setPurposes(purposeData.purposes);
        setLoadError("");
      })
      .catch((error: unknown) =>
        setLoadError(
          error instanceof Error ? error.message : "Could not load listing reference data",
        ),
      )
      .finally(() => setLoading(false));
  }, [canUpload, rolesLoaded]);

  const metadata = useMemo(
    () => ({ venueCategories, filmCategories, amenities, locations, purposes }),
    [venueCategories, filmCategories, amenities, locations, purposes],
  );
  const validCount = rows.filter((row) => row.payload && !row.result).length;
  const invalidCount = rows.filter((row) => row.errors.length).length;
  const resultCount = rows.filter((row) => row.result).length;

  const downloadTemplate = async () => {
    const categoryRows = [
      ["Type", "Category", "Available Subcategories"],
      ...venueCategories.map((item) => [
        "Venue",
        item.name,
        item.subcategories.map((child) => child.name).join(", "),
      ]),
      ...filmCategories.map((item) => [
        "Film",
        item.name,
        item.subcategories.map((child) => child.name).join(", "),
      ]),
    ];
    const instructions = [
      ["Venue Listings Template"],
      ["Add one property per row on the Venue Listings sheet. Do not rename its headers."],
      ["Separate multiple values in list columns with commas or semicolons."],
      [
        "Venue name, state, city, listing purpose, category and address are required. Owner name, mobile and email are optional.",
      ],
      [
        "For owner mobile and PIN Code, format the spreadsheet cells as Text to preserve leading zeroes.",
      ],
      [
        "Use exact names from the reference sheet for states, cities, categories, subcategories, amenities and booking purposes.",
      ],
      ["Listing Purpose(s): Venue Bookings, Film Shooting Locations, or both."],
      [
        "For film-only listings, use the Venue Category and Venue Subcategories columns for the film category and its subcategories.",
      ],
      [
        "For both listing purposes, enter the venue category and its subcategories, plus the film category and film subcategories.",
      ],
      ["Photos are intentionally not included; upload them manually after import."],
      [
        "Imported listings are pending and temporarily owned by the importing admin. Transfer ownership after the owner has an account.",
      ],
      [
        `Maximum ${MAX_ROWS} non-empty venue rows per upload. Rows with any validation error prevent the import.`,
      ],
      [],
      ["Listing Purpose Options", ...LISTING_PURPOSES],
      [],
      ["Booking Restriction Options", ...BOOKING_RESTRICTIONS],
    ];
    const referenceRows: string[][] = [
      ["Reference Type", "Name", "Related State / Category"],
      ...locations.map(
        (item) =>
          [
            item.kind === "state" ? "State" : "City",
            item.name,
            item.kind === "city"
              ? (locations.find((state) => state.kind === "state" && state.id === item.state_id)
                  ?.name ?? "")
              : "",
          ] as string[],
      ),
      ...categoryRows.slice(1).map((item) => [item[0] ?? "", item[1] ?? "", item[2] ?? ""]),
      ...amenities.map((item) => ["Amenity", item.name, ""]),
      ...purposes.map((item) => ["Booking Purpose", item.name, ""]),
    ];
    try {
      const blob = createXlsxTemplate([
        {
          name: "Venue Listings",
          data: [HEADERS],
          widths: HEADERS.map(() => 24),
          textColumns: [1, 7],
          freezeFirstRow: true,
          autoFilter: true,
        },
        {
          name: "Instructions",
          data: instructions,
          widths: [110, 32, 32],
        },
        {
          name: "Reference Data",
          data: referenceRows,
          widths: [24, 36, 48],
          freezeFirstRow: true,
          autoFilter: true,
        },
      ]);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "venue-listings-template.xlsx";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the Excel template");
    }
  };

  const parseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setRows([]);
    setFileName(file.name);
    if (file.size > MAX_FILE_BYTES) {
      toast.error("The Excel file must be 5 MB or smaller");
      event.target.value = "";
      return;
    }
    try {
      const sheet = await readSheet(file, "Venue Listings");
      if (!sheet.length) throw new Error('The workbook has no "Venue Listings" header row');
      const headerCells = sheet[0];
      if (!headerCells) throw new Error('The workbook has no "Venue Listings" header row');
      const headerRow = headerCells.map((cell) => HEADER_KEY(cellText(cell)));
      const headerIndexes = new Map<string, number>(
        headerRow.map((header, index): [string, number] => [header, index]),
      );
      const requiredHeaders = [
        "Venue Name*",
        "State*",
        "City*",
        "Listing Purpose(s)*",
        "Venue Category*",
        "Address*",
      ];
      const missingHeaders = requiredHeaders.filter(
        (header) => !headerIndexes.has(HEADER_KEY(header)),
      );
      if (missingHeaders.length)
        throw new Error(`Missing required columns: ${missingHeaders.join(", ")}`);
      const meaningfulHeaders = headerRow.filter(Boolean);
      if (new Set(meaningfulHeaders).size !== meaningfulHeaders.length)
        throw new Error("The header row contains duplicate column names");
      const dataRows = sheet
        .slice(1)
        .map((cells, index) => ({ cells: cells.map(cellText), row: index + 2 }))
        .filter(({ cells }) => cells.some((cell) => cell.length > 0));
      if (!dataRows.length) throw new Error("Add at least one venue row below the header");
      if (dataRows.length > MAX_ROWS)
        throw new Error(`Upload no more than ${MAX_ROWS} venue rows at a time`);
      setRows(
        dataRows.map(({ cells, row }) => validateWorkbookRow(cells, headerIndexes, row, metadata)),
      );
    } catch (error) {
      setRows([]);
      toast.error(error instanceof Error ? error.message : "Could not read the Excel workbook");
    } finally {
      event.target.value = "";
    }
  };

  const importRows = async () => {
    const importableRows = rows.filter((row) => row.payload);
    if (invalidCount > 0 || !importableRows.length || busy) return;
    if (
      !window.confirm(
        `Import ${importableRows.length} pending venue listing(s)? They will initially belong to your admin account, and photos must be added manually.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const response = await importAdminVenues(importableRows.map((row) => row.payload!));
      setLastBatch({
        id: response.batch_id,
        status: response.batch_status,
        imported: response.imported,
        total: response.results.length,
      });
      setRows((current) => {
        let resultIndex = 0;
        return current.map((row) => {
          if (!row.payload) return row;
          const result = response.results[resultIndex++];
          if (!result) return row;
          return { ...row, result };
        });
      });
      if (response.imported === response.results.length) {
        toast.success(
          `${response.imported} venue listing${response.imported === 1 ? "" : "s"} imported. The complete batch is ready for admin approval.`,
        );
      } else {
        toast.error(
          `${response.imported} of ${response.results.length} venue listings imported; review row results below`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Venue import failed");
    } finally {
      setBusy(false);
    }
  };

  if (!checked || !rolesLoaded || loading) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center text-muted-foreground">
        Loading Excel upload...
      </main>
    );
  }
  if (!canUpload) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-navy">Admin access required</h1>
        <Link to="/dashboard" className="mt-4 inline-block font-bold text-navy underline">
          Return to dashboard
        </Link>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-sand">
      <section className="bg-navy py-10 text-navy-foreground">
        <div className="mx-auto max-w-7xl px-4">
          <Link
            to={isAdmin ? "/admin" : "/dashboard"}
            className="text-sm font-bold text-gold underline"
          >
            {isAdmin ? "Admin Panel" : "Dashboard"}
          </Link>
          <h1 className="mt-3 font-display text-3xl font-extrabold sm:text-4xl">
            Excel Venue Upload
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-navy-foreground/80">
            Import venue details from a spreadsheet. Owner contact fields are optional and can be
            added later by an admin. Uploads are recorded against the company account and attributed
            to your staff login. Photos remain a separate manual upload step.
          </p>
        </div>
      </section>
      <section className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        {loadError && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
          >
            {loadError}
          </p>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="flex items-center gap-2 font-display text-xl font-bold text-navy">
              <FileSpreadsheet className="h-5 w-5" /> 1. Download the template
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The workbook includes listing headers, instructions, and current category, amenity,
              location, and purpose references.
            </p>
            <button
              type="button"
              onClick={() => void downloadTemplate()}
              disabled={Boolean(loadError)}
              className="mt-4 inline-flex items-center gap-2 rounded-md bg-gold px-4 py-2.5 text-sm font-bold text-navy disabled:opacity-50"
            >
              <Download className="h-4 w-4" /> Download .xlsx template
            </button>
          </div>
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="flex items-center gap-2 font-display text-xl font-bold text-navy">
              <Upload className="h-5 w-5" /> 2. Upload and preview
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Complete the Venue Listings sheet and upload the .xlsx file. Owner name, mobile, and
              email are optional and can be added later. Maximum {MAX_ROWS} rows and 5 MB.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx"
              onChange={(event) => void parseFile(event)}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={Boolean(loadError) || busy}
              className="mt-4 rounded-md bg-navy px-4 py-2.5 text-sm font-bold text-navy-foreground disabled:opacity-50"
            >
              Choose Excel file
            </button>
            {fileName && <span className="ml-3 text-sm text-muted-foreground">{fileName}</span>}
          </div>
        </div>

        <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950">
          <strong>Important:</strong> Imported listings are created as pending, with no photos,
          under the importing admin account. After the actual owner creates an account, transfer
          ownership using the existing Transfer Property page. The listing contact details in the
          sheet are property contacts, not login credentials.
        </div>

        {lastBatch && (
          <div className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <p className="font-bold text-navy">
              Upload batch: {lastBatch.imported} of {lastBatch.total} properties imported
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {lastBatch.status === "pending_approval"
                ? "The admin can review and approve this complete batch together."
                : "This batch is incomplete and cannot be approved together. Review the row results."}
            </p>
            <Link
              to="/verification-team"
              className="mt-3 inline-block rounded-md border border-border px-4 py-2 text-sm font-bold text-navy"
            >
              Open Verification Team
            </Link>
          </div>
        )}

        {rows.length > 0 && (
          <section className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-bold text-navy">
                  3. Review before import
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {rows.length} row(s) · {validCount} ready · {invalidCount} with errors
                  {resultCount > 0 ? ` · ${resultCount} processed` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void importRows()}
                disabled={busy || invalidCount > 0 || validCount === 0 || resultCount > 0}
                className="rounded-md bg-gold px-4 py-2.5 text-sm font-bold text-navy disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy
                  ? "Importing..."
                  : `Import ${validCount} valid venue${validCount === 1 ? "" : "s"}`}
              </button>
            </div>
            {invalidCount > 0 && (
              <p className="mt-3 text-sm font-semibold text-destructive">
                Resolve every row error in the Excel file and upload it again before importing.
              </p>
            )}
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="p-3">Excel row</th>
                    <th className="p-3">Venue</th>
                    <th className="p-3">Property contact</th>
                    <th className="p-3">Location</th>
                    <th className="p-3">Validation / import result</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.excelRow} className="border-b border-border/70 align-top">
                      <td className="p-3">{row.excelRow}</td>
                      <td className="p-3 font-semibold">{row.venueName || "—"}</td>
                      <td className="p-3">{row.ownerName || "—"}</td>
                      <td className="p-3">
                        {[row.city, row.state].filter(Boolean).join(", ") || "—"}
                      </td>
                      <td className="p-3">
                        {row.errors.length ? (
                          <ul className="list-inside list-disc space-y-1 text-destructive">
                            {row.errors.map((error) => (
                              <li key={error}>{error}</li>
                            ))}
                          </ul>
                        ) : row.result?.success ? (
                          <span className="font-semibold text-emerald-700">
                            Imported · property code {row.result.property_code ?? "assigned"}
                          </span>
                        ) : row.result ? (
                          <span className="text-destructive">
                            Import failed: {row.result.error}
                          </span>
                        ) : (
                          <span className="font-semibold text-emerald-700">Ready</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </section>
    </main>
  );
}
