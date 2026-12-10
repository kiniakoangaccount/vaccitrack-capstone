"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import LocationSearch from "@/app/_components/maps/LocationSearch";
import PurokSuggestionSearch from "@/app/_components/maps/PurokSuggestionSearch";
import { buildPurokAreas } from "@/lib/purok-areas";
import { getPurokRiskLevel } from "@/lib/purok-risk";
import { buildDensityRanges } from "@/lib/map-density";
import { getSpeciesMajority, type SpeciesMajority } from "@/lib/species-majority";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import { ESTEFANIA_SEARCH_VIEWBOX, isWithinEstefaniaSearchArea, type AnimalStatus } from "@/lib/map-data";
import { escapeHtml, normalizeName, resolvePosition, type PlacedAnimal } from "@/lib/map-position";

export interface MapAnimal {
  id: number | string;
  name: string;
  species: string;
  classification?: string;
  owner: string;
  purok: string;
  vaccinated: boolean;
  status: AnimalStatus | "Pending";
  vaccineDate?: string | null;
  nextDueDate?: string | null;
  vaccineType?: string;
  breed?: string;
  age?: number | null;
  contact?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface MapPurok {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
}

// Path data lifted from lucide-react's Dog/Cat icons so map markers match the
// species icons used elsewhere in the app, rendered as raw SVG since Leaflet
// divIcon only accepts an HTML string, not a React component.
const DOG_MARKER_PATHS = [
  "M11.25 16.25h1.5L12 17z",
  "M16 14v.5",
  "M4.42 11.247A13.152 13.152 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444a11.702 11.702 0 0 0-.493-3.309",
  "M8 14v.5",
  "M8.5 8.5c-.384 1.05-1.083 2.028-2.344 2.5-1.931.722-3.576-.297-3.656-1-.113-.994 1.177-6.53 4-7 1.923-.321 3.651.845 3.651 2.235A7.497 7.497 0 0 1 14 5.277c0-1.39 1.844-2.598 3.767-2.277 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5",
];
const CAT_MARKER_PATHS = [
  "M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z",
  "M8 14v.5",
  "M16 14v.5",
  "M11.25 16.25h1.5L12 17l-.75-.75Z",
];

function speciesMarkerSvg(species: string, size: number): string {
  const paths = species === "Cat" ? CAT_MARKER_PATHS : DOG_MARKER_PATHS;
  const d = paths.map((p) => `<path d="${p}"/>`).join("");
  const glyphSize = Math.round(size * 0.58);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${glyphSize}" height="${glyphSize}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
}

function markerHtml(color: string, species: string, approximate: boolean, size: number): string {
  const ring = approximate ? "border:2px dashed #fff;opacity:.8;" : "";
  return `<span style="background:${color};border-radius:50%;display:grid;place-items:center;width:${size}px;height:${size}px;box-sizing:border-box;${ring}">${speciesMarkerSvg(species, size)}</span>`;
}

function clusterHtml(colors: string[], size: number, count = colors.length): string {
  const colorCounts = new Map<string, number>();
  for (const color of colors) colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
  let position = 0;
  const segments = Array.from(colorCounts, ([color, count]) => {
    const start = (position / colors.length) * 100;
    position += count;
    return `${color} ${start}% ${(position / colors.length) * 100}%`;
  });
  const innerSize = Math.round(size * 0.64);
  const countSize = Math.max(10, Math.round(size * 0.34));
  return `<span style="background:conic-gradient(${segments.join(",")});border:3px solid #fff;border-radius:50%;display:grid;place-items:center;width:${size}px;height:${size}px;box-sizing:border-box;box-shadow:0 1px 4px rgba(0,0,0,.35);"><span style="background:#fff;color:#294438;border-radius:50%;display:grid;place-items:center;width:${innerSize}px;height:${innerSize}px;font-weight:800;font-size:${countSize}px;">${count}</span></span>`;
}

function animalMarkerSize(zoom: number): number {
  return Math.max(18, Math.min(34, Math.round(20 + (zoom - 12) * 1.8)));
}

function clusterMarkerSize(zoom: number): number {
  return Math.max(30, Math.min(46, Math.round(34 + (zoom - 12) * 2)));
}

function animalIcon(color: string, species: string, approximate: boolean, size: number): L.DivIcon {
  return L.divIcon({
    className: "animal-marker",
    html: markerHtml(color, species, approximate, size),
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

type MapVaccinationCategory = "Vaccinated" | "Expiring soon" | "Expired" | "Unvaccinated";
const DENSITY_COLORS = [
  "var(--map-density-1)",
  "var(--map-density-2)",
  "var(--map-density-3)",
  "var(--map-density-4)",
  "var(--map-density-5)",
] as const;
type MapView = "Risk heatmap" | "Dogs vs cats" | "Density heatmap" | "Animals";
const MAP_VIEWS: MapView[] = ["Risk heatmap", "Dogs vs cats", "Density heatmap", "Animals"];
const VACCINATION_CATEGORIES: MapVaccinationCategory[] = ["Vaccinated", "Expiring soon", "Expired", "Unvaccinated"];
// Puroks are stored as center points, so areas are approximated up to this distance from each center.
const PUROK_AREA_MAX_RADIUS_METERS = 320;
const SPECIES_MAJORITY: Record<SpeciesMajority, { label: string; color: string; foreground: string }> = {
  dogs: { label: "More dogs", color: "var(--map-species-dogs)", foreground: "#FFFFFF" },
  cats: { label: "More cats", color: "var(--map-species-cats)", foreground: "#FFFFFF" },
  equal: { label: "Equal dogs and cats", color: "var(--map-species-equal)", foreground: "#0F172A" },
  none: { label: "No animals", color: "var(--map-risk-no-data)", foreground: "#FFFFFF" },
};
const PANEL_TEXT: Record<MapView, { title: string; hint: string }> = {
  "Risk heatmap": { title: "Purok risk heatmap", hint: "Color shows risk; the shaded shape is the approximate purok area and the number is the at-risk count. Click a marker or area for its report." },
  "Dogs vs cats": { title: "Dogs and cats by purok", hint: "Color shows which species is more common; the number is the animal count. Click a marker for its report." },
  "Density heatmap": { title: "Animal density by purok", hint: "Blue shades show animal counts. Click a marker for its report." },
  Animals: { title: "Animal locations", hint: "Marker colors show vaccination status. Use the filters above or click a marker for animal details." },
};
const purokMarkerDetails = new WeakMap<L.Marker, { color: string; count: number }>();
const clusterMarkerColors = new WeakMap<L.Marker, string>();
const animalMarkerDetails = new WeakMap<L.Marker, { species: string; approximate: boolean }>();

function vaccinationCategory(animal: MapAnimal): MapVaccinationCategory {
  if (animal.status === "Expired") return "Expired";
  if (animal.status === "Due soon") return "Expiring soon";
  return animal.status === "Vaccinated" ? "Vaccinated" : "Unvaccinated";
}

function statusColor(category: MapVaccinationCategory): string {
  switch (category) {
    case "Vaccinated": return "var(--status-vaccinated)";
    case "Expiring soon": return "var(--status-due)";
    case "Expired": return "var(--status-overdue)";
    case "Unvaccinated": return "var(--status-unvaccinated)";
  }
}

function statusClass(category: MapVaccinationCategory): string {
  switch (category) {
    case "Vaccinated": return "status-good";
    case "Expiring soon": return "status-warn";
    case "Expired": return "status-overdue";
    case "Unvaccinated": return "status-neutral";
  }
}

function formatMapDate(value?: string | null): string {
  if (!value) return "Not recorded";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export interface LeafletMapHandle {
  flyTo: (lat: number, lng: number, zoom?: number) => boolean;
}

interface LeafletMapProps {
  animals: MapAnimal[];
  puroks: MapPurok[];
  onAnimalSelect?: (animalId: MapAnimal["id"]) => void;
  onPickCoordinates?: (lat: number, lng: number) => void;
  onPickOutsideArea?: () => void;
  pickMode?: boolean;
  // A plain callback instead of a forwarded ref: this component is loaded via
  // next/dynamic, whose wrapper is a plain function component and silently
  // drops any ref passed through it.
  onMapReady?: (handle: LeafletMapHandle) => void;
}

export default function LeafletMap({
  animals,
  puroks,
  onAnimalSelect,
  onPickCoordinates,
  onPickOutsideArea,
  pickMode = false,
  onMapReady,
}: LeafletMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const markersLayer = useRef<L.MarkerClusterGroup | null>(null);
  const purokSummaryLayer = useRef<L.MarkerClusterGroup | null>(null);
  // Puroks with no animals stay out of the cluster group, so they never hide
  // the color of a populated purok next to them.
  const emptyPurokLayer = useRef<L.LayerGroup | null>(null);
  const purokAreaLayer = useRef<L.LayerGroup | null>(null);
  const [leafletBasemapStatus, setLeafletBasemapStatus] = useState<"loading" | "ready" | "fallback" | "error">("loading");
  const [mapView, setMapView] = useState<MapView>("Risk heatmap");
  const [speciesFilter, setSpeciesFilter] = useState("All");
  const [classificationFilter, setClassificationFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [purokFilter, setPurokFilter] = useState("");
  const [mapSearch, setMapSearch] = useState("");
  const [selectedAnimal, setSelectedAnimal] = useState<MapAnimal | null>(null);
  const [selectedPurokId, setSelectedPurokId] = useState<number | null>(null);

  // Read the latest pickMode/onPickCoordinates from the click handler via refs
  // instead of the effect below, so the map is created once per mount and
  // never torn down just because the parent re-rendered with a new callback
  // identity (e.g. after every pin placement, which itself triggers a
  // re-render — recreating the map on every click broke picking a 2nd pin).
  const pickModeRef = useRef(pickMode);
  const onPickCoordinatesRef = useRef(onPickCoordinates);
  const onPickOutsideAreaRef = useRef(onPickOutsideArea);
  const onMapReadyRef = useRef(onMapReady);
  const onAnimalSelectRef = useRef(onAnimalSelect);
  useEffect(() => {
    pickModeRef.current = pickMode;
    onPickCoordinatesRef.current = onPickCoordinates;
    onPickOutsideAreaRef.current = onPickOutsideArea;
    onMapReadyRef.current = onMapReady;
    onAnimalSelectRef.current = onAnimalSelect;
  }, [pickMode, onPickCoordinates, onPickOutsideArea, onMapReady, onAnimalSelect]);

  useEffect(() => {
    if (!selectedAnimal && selectedPurokId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelectedAnimal(null);
      setSelectedPurokId(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedAnimal, selectedPurokId]);

  const purokByName = useMemo(() => new Map(puroks.map((p) => [normalizeName(p.name), p] as const)), [puroks]);
  const placed = useMemo<PlacedAnimal<MapAnimal>[]>(
    () =>
      animals.flatMap((animal) => {
        const result = resolvePosition(animal, purokByName);
        return result ? [result] : [];
      }),
    [animals, purokByName],
  );
  const unplacedCount = animals.length - placed.length;

  useEffect(() => {
    const el = mapRef.current;
    if (!el || mapInstance.current) return;
    setLeafletBasemapStatus("loading");

    const bounds = L.latLngBounds(
      [ESTEFANIA_SEARCH_VIEWBOX.south, ESTEFANIA_SEARCH_VIEWBOX.west],
      [ESTEFANIA_SEARCH_VIEWBOX.north, ESTEFANIA_SEARCH_VIEWBOX.east]
    );
    const map = L.map(el, {
      zoomControl: false,
      maxBounds: bounds,
      maxBoundsViscosity: 1,
      scrollWheelZoom: true,
    });
    map.setView([10.6695, 122.987], 14);
    L.control.zoom({
      position: "topright",
      zoomInTitle: "Zoom in",
      zoomOutTitle: "Zoom out to the Estefania area limit",
    }).addTo(map);

    let usedFallbackBasemap = false;
    let primaryLoaded = false;
    let primaryFailureTimer: ReturnType<typeof setTimeout> | undefined;
    let fallbackLoaded = false;
    let fallbackFailureTimer: ReturnType<typeof setTimeout> | undefined;
    const primaryBasemap = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    const fallbackBasemap = L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
      subdomains: "abcd",
      maxZoom: 20,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    });
    const reportFallbackFailure = (delay: number) => {
      if (fallbackFailureTimer) clearTimeout(fallbackFailureTimer);
      fallbackFailureTimer = setTimeout(() => {
        if (!fallbackLoaded) setLeafletBasemapStatus("error");
        fallbackFailureTimer = undefined;
      }, delay);
    };
    const activateFallback = () => {
      primaryFailureTimer = undefined;
      if (primaryLoaded || usedFallbackBasemap) return;
      usedFallbackBasemap = true;
      setLeafletBasemapStatus("loading");
      map.removeLayer(primaryBasemap);
      fallbackBasemap.addTo(map);
      reportFallbackFailure(10000);
    };
    primaryBasemap.on("tileload", () => {
      if (usedFallbackBasemap) return;
      primaryLoaded = true;
      if (primaryFailureTimer) clearTimeout(primaryFailureTimer);
      setLeafletBasemapStatus("ready");
    });
    primaryBasemap.on("tileerror", () => {
      if (primaryLoaded || usedFallbackBasemap || primaryFailureTimer) return;
      setLeafletBasemapStatus("loading");
      primaryFailureTimer = setTimeout(activateFallback, 3500);
    });
    fallbackBasemap.on("tileload", () => {
      fallbackLoaded = true;
      if (fallbackFailureTimer) clearTimeout(fallbackFailureTimer);
      setLeafletBasemapStatus("fallback");
    });
    fallbackBasemap.on("tileerror", () => {
      if (!fallbackLoaded) reportFallbackFailure(5000);
    });
    primaryBasemap.addTo(map);
    primaryFailureTimer = setTimeout(activateFallback, 8000);
    markersLayer.current = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 40,
      spiderfyOnMaxZoom: true,
      zoomToBoundsOnClick: true,
      iconCreateFunction: (cluster) => {
        const colors = cluster.getAllChildMarkers().map((marker) => clusterMarkerColors.get(marker) ?? "var(--status-vaccinated)");
        const size = clusterMarkerSize(map.getZoom());
        return L.divIcon({ className: "animal-cluster", html: clusterHtml(colors, size), iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
      },
    }).addTo(map);
    map.on("zoomend", () => {
      const cluster = markersLayer.current;
      if (!cluster) return;
      const zoom = map.getZoom();
      cluster.eachLayer((layer) => {
        if (!(layer instanceof L.Marker)) return;
        const color = clusterMarkerColors.get(layer);
        const details = animalMarkerDetails.get(layer);
        if (color && details) layer.setIcon(animalIcon(color, details.species, details.approximate, animalMarkerSize(zoom)));
      });
      cluster.refreshClusters();
    });
    purokAreaLayer.current = L.layerGroup().addTo(map);
    emptyPurokLayer.current = L.layerGroup().addTo(map);
    purokSummaryLayer.current = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 30,
      spiderfyOnMaxZoom: true,
      zoomToBoundsOnClick: true,
      iconCreateFunction: (cluster) => {
        const puroks = cluster.getAllChildMarkers().flatMap((marker) => purokMarkerDetails.get(marker) ?? []);
        const colors = puroks.map((purok) => purok.color);
        const count = puroks.reduce((total, purok) => total + purok.count, 0);
        const size = 40;
        return L.divIcon({
          className: "purok-risk-cluster",
          html: `<div role="img" aria-label="${cluster.getChildCount()} nearby puroks, ${count} animals counted. Click to zoom in.">${clusterHtml(colors, size, count)}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
      },
    }).addTo(map);

    mapInstance.current = map;

    let fitted = false;
    const fitToArea = () => {
      map.invalidateSize({ animate: false });
      const size = map.getSize();
      if (size.x === 0 || size.y === 0) return;
      const minZoom = map.getBoundsZoom(bounds, false, L.point(16, 16));
      map.setMinZoom(minZoom);
      if (!fitted) {
        map.fitBounds(bounds, { padding: [8, 8] });
        fitted = true;
      } else if (map.getZoom() < minZoom) {
        map.setZoom(minZoom);
      }
    };
    const observer = new ResizeObserver(fitToArea);
    observer.observe(el);
    fitToArea();

    map.on("click", (e: L.LeafletMouseEvent) => {
      if (!pickModeRef.current || !onPickCoordinatesRef.current) return;
      if (isWithinEstefaniaSearchArea(e.latlng.lat, e.latlng.lng)) {
        onPickCoordinatesRef.current(e.latlng.lat, e.latlng.lng);
      } else {
        onPickOutsideAreaRef.current?.();
      }
    });

    onMapReadyRef.current?.({
      flyTo: (lat, lng, zoom = 16) => {
        const currentMap = mapInstance.current;
        if (!currentMap || !isWithinEstefaniaSearchArea(lat, lng)) return false;
        currentMap.flyTo([lat, lng], zoom, { animate: true });
        return true;
      },
    });

    return () => {
      observer.disconnect();
      if (primaryFailureTimer) clearTimeout(primaryFailureTimer);
      if (fallbackFailureTimer) clearTimeout(fallbackFailureTimer);
      map.remove();
      mapInstance.current = null;
      markersLayer.current = null;
      purokSummaryLayer.current = null;
      emptyPurokLayer.current = null;
      purokAreaLayer.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstance.current;
    if (map) map.getContainer().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode]);

  const purokHeatmapAnimals = useMemo(() => {
    const term = mapSearch.trim().toLowerCase();
    return placed
      .map((placedAnimal) => placedAnimal.animal)
      .filter((animal) => {
        const classification = animal.classification ?? "Pet";
        const matchesSearch = !term || [animal.name, animal.owner, animal.purok, animal.species, classification].some((value) => String(value ?? "").toLowerCase().includes(term));
        const matchesSpecies = speciesFilter === "All" || animal.species === speciesFilter;
        const matchesClassification = classificationFilter === "All" || classification === classificationFilter;
        const matchesPurok = !purokFilter.trim() || animal.purok.toLocaleLowerCase().includes(purokFilter.trim().toLocaleLowerCase());
        return matchesSearch && matchesSpecies && matchesClassification && matchesPurok;
      });
  }, [placed, mapSearch, speciesFilter, classificationFilter, purokFilter]);

  const purokSummary = useMemo(() => {
    return puroks.map((purok) => {
      const normalizedPurok = normalizeName(purok.name);
      const list = purokHeatmapAnimals.filter((animal) => normalizeName(animal.purok) === normalizedPurok);
      const never = list.filter((animal) => animal.status === "Unvaccinated").length;
      const expired = list.filter((animal) => animal.status === "Expired").length;
      const dueSoon = list.filter((animal) => animal.status === "Due soon").length;
      const current = list.filter((animal) => animal.status === "Vaccinated").length;
      const dogs = list.filter((animal) => animal.species === "Dog").length;
      const strays = list.filter((animal) => animal.classification === "Stray").length;
      return { purok, never, expired, dueSoon, current, dogs, cats: list.length - dogs, strays, total: list.length };
    }).sort((a, b) =>
      (b.never + b.expired) - (a.never + a.expired)
      || b.never - a.never
      || a.purok.name.localeCompare(b.purok.name)
    );
  }, [puroks, purokHeatmapAnimals]);

  const purokAreas = useMemo(() => buildPurokAreas(puroks, PUROK_AREA_MAX_RADIUS_METERS), [puroks]);

  const densityRanges = useMemo(() => {
    return buildDensityRanges(purokSummary.map((item) => item.total), DENSITY_COLORS);
  }, [purokSummary]);

  const displayedPurokSummary = useMemo(
    () => mapView === "Density heatmap" || mapView === "Dogs vs cats"
      ? [...purokSummary].sort((a, b) => b.total - a.total || a.purok.name.localeCompare(b.purok.name))
      : purokSummary,
    [mapView, purokSummary],
  );

  const selectedPurok = selectedPurokId === null ? null : purokSummary.find((item) => item.purok.id === selectedPurokId) ?? null;

  useEffect(() => {
    const summary = purokSummaryLayer.current;
    const empty = emptyPurokLayer.current;
    if (!summary || !empty || !mapInstance.current) return;
    const areas = purokAreaLayer.current;
    summary.clearLayers();
    empty.clearLayers();
    areas?.clearLayers();
    if (mapView === "Animals") return;
    // Leaflet writes path colors as SVG attributes, which cannot read CSS variables.
    const mapStyles = getComputedStyle(mapInstance.current.getContainer());
    const resolveColor = (color: string) => {
      const variable = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
      return variable ? mapStyles.getPropertyValue(variable).trim() || color : color;
    };

    for (const item of purokSummary) {
      const bad = item.never + item.expired;
      const isDensityView = mapView === "Density heatmap";
      const isSpeciesView = mapView === "Dogs vs cats";
      const majority = SPECIES_MAJORITY[getSpeciesMajority(item.dogs, item.cats)];
      const displayedCount = isDensityView || isSpeciesView ? item.total : bad;
      const size = item.total === 0 ? 14 : Math.min(46, Math.max(26, Math.round(26 + 2.5 * Math.sqrt(displayedCount))));
      const risk = getPurokRiskLevel(item.total, bad);
      const densityRange = densityRanges.find((range) => item.total >= range.min && item.total <= range.max);
      const fill = isSpeciesView
        ? majority.color
        : isDensityView
        ? densityRange?.color ?? "var(--map-density-no-data)"
        : risk === "HIGH"
          ? "var(--map-risk-high)"
          : risk === "MODERATE"
            ? "var(--map-risk-moderate)"
            : risk === "LOW"
              ? "var(--map-risk-low)"
              : "var(--map-risk-no-data)";
      const densityIndex = densityRange ? densityRanges.indexOf(densityRange) : -1;
      const foreground = isSpeciesView
        ? majority.foreground
        : isDensityView
        ? densityIndex >= 3 ? "#FFFFFF" : "#0F172A"
        : risk === "HIGH" || risk === "NO DATA" ? "#FFFFFF" : "#0F172A";
      const riskPercent = item.total ? Math.round((bad / item.total) * 100) : 0;
      const markerLabel = isDensityView
        ? `${item.purok.name}: ${item.total} animal${item.total === 1 ? "" : "s"}`
        : isSpeciesView
        ? `${item.purok.name}: ${majority.label}, ${item.dogs} dogs and ${item.cats} cats`
        : `${item.purok.name}: ${risk} risk, ${riskPercent}% at risk`;
      const tooltip = isDensityView
        ? `<strong>${escapeHtml(item.purok.name)}</strong><br/>${item.total} animal${item.total === 1 ? "" : "s"}<br/>Dogs: ${item.dogs} · Cats: ${item.cats}`
        : isSpeciesView
        ? `<strong>${escapeHtml(item.purok.name)}</strong><br/>${majority.label}<br/>Dogs: ${item.dogs} · Cats: ${item.cats}`
        : `<strong>${escapeHtml(item.purok.name)}</strong><br/>${risk} risk · ${riskPercent}% at risk (${bad}/${item.total})<br/>Never vaccinated: ${item.never}<br/>Expired: ${item.expired}<br/>Due soon: ${item.dueSoon}<br/>Current: ${item.current}`;
      const icon = L.divIcon({
        className: `purok-summary-marker${isDensityView ? " density-marker" : " risk-marker"}`,
        html: `<div class="purok-summary-circle" style="width:${size}px;height:${size}px;background:${fill};color:${foreground}" aria-label="${escapeHtml(markerLabel)}"><span>${item.total === 0 ? "" : displayedCount}</span></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker([item.purok.latitude, item.purok.longitude], { icon, riseOnHover: true, riseOffset: 500, zIndexOffset: item.total === 0 ? -1000 : 0 })
        .bindTooltip(tooltip)
        .on("click", () => setSelectedPurokId(item.purok.id));
      const areaRing = purokAreas.get(item.purok.id);
      if (areas && areaRing) {
        const areaColor = resolveColor(item.total === 0 ? "var(--map-risk-no-data)" : fill);
        L.polygon(areaRing, {
          color: areaColor,
          weight: 1.5,
          opacity: item.total === 0 ? 0.35 : 0.8,
          fillColor: areaColor,
          fillOpacity: item.total === 0 ? 0.1 : 0.35,
        })
          .bindTooltip(tooltip, { sticky: true })
          .on("click", () => { if (!pickModeRef.current) setSelectedPurokId(item.purok.id); })
          .addTo(areas);
      }
      purokMarkerDetails.set(marker, { color: fill, count: displayedCount });
      (item.total === 0 ? empty : summary).addLayer(marker);
    }
  }, [densityRanges, purokAreas, purokSummary, mapView]);

  // Animal markers
  useEffect(() => {
    const cluster = markersLayer.current;
    if (!cluster) return;

    cluster.clearLayers();
    if (mapView !== "Animals") return;

    const term = mapSearch.trim().toLowerCase();
    const visible = placed.filter(({ animal: animal }) => {
      const classification = animal.classification ?? "Pet";
      const matchesSearch = !term || [animal.name, animal.owner, animal.purok, animal.species, classification].some((value) => String(value ?? "").toLowerCase().includes(term));
      const matchesSpecies = speciesFilter === "All" || animal.species === speciesFilter;
      const matchesClassification = classificationFilter === "All" || classification === classificationFilter;
      const matchesStatus = statusFilter === "All" || vaccinationCategory(animal) === statusFilter;
      const matchesPurok = !purokFilter.trim() || animal.purok.toLocaleLowerCase().includes(purokFilter.trim().toLocaleLowerCase());
      return matchesSearch && matchesSpecies && matchesClassification && matchesStatus && matchesPurok;
    });

    for (const { animal, lat, lng, approximate } of visible) {
      const category = vaccinationCategory(animal);
      const color = statusColor(category);
      const classification = animal.classification ?? "Pet";

      const tooltip =
        `<strong>${escapeHtml(animal.name)}</strong><br/>${escapeHtml(animal.species)} · ${escapeHtml(animal.purok)}` +
        `<br/>${escapeHtml(classification)} · ${escapeHtml(animal.owner)}<br/><em>${escapeHtml(category)}</em>` +
        (approximate ? "<br/><small>Approximate position (purok center)</small>" : "");
      const iconSize = animalMarkerSize(mapInstance.current?.getZoom() ?? 14);
      const marker = L.marker([lat, lng], {
        title: `${animal.name} — ${category}. Click to show details.`,
        icon: animalIcon(color, animal.species, approximate, iconSize),
      })
        .bindTooltip(tooltip, { direction: "top" });
      clusterMarkerColors.set(marker, color);
      animalMarkerDetails.set(marker, { species: animal.species, approximate });
      marker.on("click", () => {
        marker.closeTooltip();
        const selectAnimal = onAnimalSelectRef.current;
        if (selectAnimal) selectAnimal(animal.id);
        else setSelectedAnimal(animal);
      });
      cluster.addLayer(marker);
    }
  }, [placed, mapView, mapSearch, speciesFilter, classificationFilter, statusFilter, purokFilter]);

  return (
    <div className="leaflet-map-wrap">
      <div className="leaflet-map-toolbar">
        {!pickMode && <PurokSuggestionSearch className="map-purok-suggestions" ariaLabel="Search map" placeholder="Search animals or puroks on map..." value={mapSearch} options={puroks.map((purok) => purok.name)} onChange={setMapSearch} />}
        {!pickMode && <select aria-label="Filter by species" value={speciesFilter} onChange={(event) => setSpeciesFilter(event.target.value)}>
          <option value="All">All species</option>
          <option value="Dog">Dogs</option>
          <option value="Cat">Cats</option>
        </select>}
        {!pickMode && <select aria-label="Filter by pet or stray classification" value={classificationFilter} onChange={(event) => setClassificationFilter(event.target.value)}>
          <option value="All">Pets and strays</option>
          <option value="Pet">Pets</option>
          <option value="Stray">Strays</option>
        </select>}
        {!pickMode && <select aria-label="Filter by vaccination status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="All">All statuses</option>
          <option value="Vaccinated">Vaccinated</option>
          <option value="Expiring soon">Expiring soon</option>
          <option value="Expired">Expired</option>
          <option value="Unvaccinated">Unvaccinated</option>
        </select>}
        {!pickMode && <LocationSearch label="Search by purok:" value={purokFilter} options={puroks.map((purok) => purok.name)} placeholder="Type a purok name..." onChange={setPurokFilter} compact className="leaflet-purok-filter" />}
        {!pickMode && (
          <div className="leaflet-map-views" aria-label="Map view">
            {MAP_VIEWS.map((view) => (
              <button
                type="button"
                key={view}
                aria-pressed={mapView === view}
                className={`leaflet-toggle${mapView === view ? " active" : ""}`}
                onClick={() => {
                  setMapView(view);
                }}
              >
                {view}
              </button>
            ))}
          </div>
        )}
      </div>
      {unplacedCount > 0 && (
        <div className="leaflet-map-note" role="status" style={{ padding: "6px 10px", fontSize: "0.85rem" }}>
          {unplacedCount > 0 &&
            `${unplacedCount} ${unplacedCount === 1 ? "animal is" : "animals are"} not on the map because no valid location or purok was found.`}
        </div>
      )}
      <div ref={mapRef} className="leaflet-map-canvas" />
      {leafletBasemapStatus !== "ready" ? (
        <div className={`leaflet-map-feedback${leafletBasemapStatus === "error" ? " is-error" : ""}`} role={leafletBasemapStatus === "error" ? "alert" : "status"}>
          <span>{leafletBasemapStatus === "loading" ? "Loading map tiles…" : leafletBasemapStatus === "fallback" ? "Primary basemap unavailable. Showing fallback tiles." : "Map tiles are unavailable. Animal locations may still be incomplete."}</span>
        </div>
      ) : null}
      {selectedAnimal && typeof document !== "undefined" && createPortal(
        <div
          className="map-animal-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => event.target === event.currentTarget && setSelectedAnimal(null)}
        >
          <section className="map-animal-modal" role="dialog" aria-modal="true" aria-labelledby="map-animal-title">
            <div className="map-animal-modal-heading">
              <div>
                <p className="eyebrow">OWNER</p>
                <p className="map-animal-owner">{selectedAnimal.owner || "Owner not recorded"}</p>
                <h2 id="map-animal-title">{selectedAnimal.name}</h2>
                <p>{selectedAnimal.species} · {selectedAnimal.purok}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close animal status" autoFocus onClick={() => setSelectedAnimal(null)}>×</button>
            </div>
            <span className={`status ${statusClass(vaccinationCategory(selectedAnimal))}`}><i />{vaccinationCategory(selectedAnimal)}</span>
            <dl className="map-animal-modal-details">
              <div><dt>Classification</dt><dd>{selectedAnimal.classification ?? "Pet"}</dd></div>
              <div><dt>Contact</dt><dd>{selectedAnimal.contact || "Not recorded"}</dd></div>
              <div><dt>Breed</dt><dd>{selectedAnimal.breed || "Not recorded"}</dd></div>
              <div><dt>Age</dt><dd>{selectedAnimal.age == null ? "Not recorded" : `${selectedAnimal.age} months`}</dd></div>
              <div><dt>Vaccine</dt><dd>{selectedAnimal.vaccineType || "Not recorded"}</dd></div>
              <div><dt>Last vaccinated</dt><dd>{formatMapDate(selectedAnimal.vaccineDate)}</dd></div>
              <div><dt>Next due</dt><dd>{formatMapDate(selectedAnimal.nextDueDate)}</dd></div>
            </dl>
            <div className="map-animal-modal-actions">
              <button type="button" className="secondary-button" onClick={() => setSelectedAnimal(null)}>Close</button>
            </div>
          </section>
        </div>,
        document.body,
      )}
      {selectedPurok && typeof document !== "undefined" && createPortal(
        <div
          className="map-animal-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => event.target === event.currentTarget && setSelectedPurokId(null)}
        >
          <section className="map-animal-modal" role="dialog" aria-modal="true" aria-labelledby="map-purok-title">
            <div className="map-animal-modal-heading">
              <div>
                <p className="eyebrow">PUROK REPORT</p>
                <h2 id="map-purok-title">{selectedPurok.purok.name}</h2>
                <p>{SPECIES_MAJORITY[getSpeciesMajority(selectedPurok.dogs, selectedPurok.cats)].label}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close purok report" autoFocus onClick={() => setSelectedPurokId(null)}>×</button>
            </div>
            <dl className="map-animal-modal-details">
              <div><dt>Total animals</dt><dd>{selectedPurok.total}</dd></div>
              <div><dt>Risk level</dt><dd>{getPurokRiskLevel(selectedPurok.total, selectedPurok.never + selectedPurok.expired)}{selectedPurok.total > 0 && ` (${Math.round(((selectedPurok.never + selectedPurok.expired) / selectedPurok.total) * 100)}% at risk)`}</dd></div>
              <div><dt>Dogs</dt><dd>{selectedPurok.dogs}</dd></div>
              <div><dt>Cats</dt><dd>{selectedPurok.cats}</dd></div>
              <div><dt>Registered</dt><dd>{selectedPurok.total - selectedPurok.strays}</dd></div>
              <div><dt>Not registered (strays)</dt><dd>{selectedPurok.strays}</dd></div>
              <div><dt>Vaccinated (includes due soon)</dt><dd>{selectedPurok.current + selectedPurok.dueSoon}</dd></div>
              <div><dt>Due soon</dt><dd>{selectedPurok.dueSoon}</dd></div>
              <div><dt>Expired</dt><dd>{selectedPurok.expired}</dd></div>
              <div><dt>Unvaccinated</dt><dd>{selectedPurok.never}</dd></div>
            </dl>
            {(mapSearch.trim() || speciesFilter !== "All" || classificationFilter !== "All" || purokFilter.trim()) && (
              <p className="map-purok-filter-note">These counts follow the filters set on the map.</p>
            )}
            <div className="map-animal-modal-actions">
              <button type="button" className="secondary-button" onClick={() => setSelectedPurokId(null)}>Close</button>
            </div>
          </section>
        </div>,
        document.body,
      )}
      {!pickMode && (
        <div className={`leaflet-purok-panel${mapView === "Density heatmap" || mapView === "Dogs vs cats" ? " is-density" : ""}`}>
          <div className="leaflet-purok-panel-heading">
            <div>
              <strong>{PANEL_TEXT[mapView].title}</strong>
              <span>{PANEL_TEXT[mapView].hint}</span>
            </div>
            <div className="leaflet-map-legend" role="list" aria-label={
              mapView === "Animals" ? "Animal vaccination status legend"
                : mapView === "Density heatmap" ? "Animal density count legend"
                  : mapView === "Dogs vs cats" ? "Dog and cat majority legend"
                    : "Purok risk legend"
            }>
              {mapView === "Animals" ? (
                VACCINATION_CATEGORIES.map((category) => (
                  <span role="listitem" key={category}><i style={{ background: statusColor(category) }} />{category}</span>
                ))
              ) : mapView === "Density heatmap" ? (
                <>
                  <span role="listitem"><i style={{ background: "var(--map-density-no-data)" }} />0 animals</span>
                  {densityRanges.map((range) => (
                    <span role="listitem" key={`${range.min}-${range.max}`}>
                      <i style={{ background: range.color }} />
                      {range.min === range.max ? `${range.min}` : `${range.min}–${range.max}`} {range.min === 1 && range.max === 1 ? "animal" : "animals"}
                    </span>
                  ))}
                </>
              ) : mapView === "Dogs vs cats" ? (
                Object.values(SPECIES_MAJORITY).map((entry) => (
                  <span role="listitem" key={entry.label}><i style={{ background: entry.color }} />{entry.label}</span>
                ))
              ) : (
                <>
                  <span role="listitem"><i style={{ background: "var(--map-risk-high)" }} />High (&gt;50%)</span>
                  <span role="listitem"><i style={{ background: "var(--map-risk-moderate)" }} />Moderate (&gt;30%)</span>
                  <span role="listitem"><i style={{ background: "var(--map-risk-low)" }} />Low (&lt;=30%)</span>
                  <span role="listitem"><i style={{ background: "var(--map-risk-no-data)" }} />No data</span>
                </>
              )}
            </div>
          </div>
          <ol className="leaflet-purok-list">
            {displayedPurokSummary.map((item) => (
              <li key={item.purok.id}>
                <button type="button" onClick={() => {
                  mapInstance.current?.setView([item.purok.latitude, item.purok.longitude], 17);
                  setSelectedPurokId(item.purok.id);
                }}>
                  <span><strong>{item.purok.name}</strong><small>{mapView === "Density heatmap" || mapView === "Dogs vs cats" ? `${item.dogs} dogs, ${item.cats} cats` : `${item.never} unvaccinated, ${item.expired} expired`}</small></span>
                  <b>{mapView === "Density heatmap" || mapView === "Dogs vs cats" ? item.total : item.never + item.expired}</b>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
