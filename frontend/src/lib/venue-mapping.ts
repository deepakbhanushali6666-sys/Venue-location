import fallbackImage from "@/assets/cat-villa.jpg";
import type { CategorySlug, Venue } from "@/data/venues";
import { getYouTubeVideoId } from "@/lib/youtube";

export type VenueRow = {
  id: string;
  slug: string;
  name: string;
  category: string;
  subcategory?: string[];
  film_category?: string | null;
  film_subcategory?: string[] | null;
  city: string;
  state: string;
  area: string;
  pincode?: string;
  capacity: number;
  starting_price: number;
  parking: string;
  description: string;
  amenities: string[];
  suitable_for: string[];
    booking_purposes?: string[];
  booking_restrictions?: string[] | null;
  property_code?: string | null;
  photos: string[];
  video_url: string;
  map_query: string;
  featured: boolean;
  featured_order?: number;
  show_pricing?: boolean | null;
};

export function rowToVenue(row: VenueRow): Venue {
  return {
    slug: row.slug,
    name: row.name,
    category: row.category as CategorySlug,
    city: row.city,
    state: row.state,
    area: row.area,
    ...(row.pincode ? { pincode: row.pincode } : {}),
    ...(row.film_category ? { filmCategory: row.film_category } : {}),
    ...(row.film_subcategory?.length ? { filmSubcategory: row.film_subcategory } : {}),
    capacity: row.capacity,
    startingPrice: row.starting_price,
    parking: row.parking || "On request",
    rating: 4.5,
    featured: row.featured,
    featuredOrder: row.featured_order ?? 0,
    showPricing: row.show_pricing !== false,
    suitableFor: row.suitable_for,
      ...(row.booking_purposes ? { bookingPurposes: row.booking_purposes } : {}),
      ...(row.booking_restrictions?.length ? { bookingRestrictions: row.booking_restrictions } : {}),
      ...(row.property_code ? { propertyCode: row.property_code } : {}),
    amenities: row.amenities,
    description: row.description,
    images: row.photos.length > 0 ? row.photos : [fallbackImage],
    hasPhotos: row.photos.length > 0,
    videoId: extractYouTubeId(row.video_url),
    mapQuery: row.map_query || `${row.area} ${row.city}`,
    ...(row.subcategory?.length ? { subcategory: row.subcategory } : {}),
  };
}

export function extractYouTubeId(url: string) {
  return getYouTubeVideoId(url) ?? "";
}

export const VENUE_SELECT =
  "id, slug, name, category, city, state, area, pincode, capacity, starting_price, parking, description, amenities, suitable_for, booking_purposes, booking_restrictions, property_code, photos, video_url, map_query, featured";
