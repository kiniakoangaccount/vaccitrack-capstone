"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import LocationSearch from "@/app/_components/maps/LocationSearch";
import PurokSuggestionSearch from "@/app/_components/maps/PurokSuggestionSearch";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import { Map as MapLibreMap, NavigationControl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Deck } from "@deck.gl/core";
import { ColumnLayer, ScatterplotLayer } from "@deck.gl/layers";
import { ESTEFANIA_SEARCH_VIEWBOX, isWithinEstefaniaSearchArea } from "@/lib/map-data";
import { escapeHtml, normalizeName, resolvePosition, type PlacedAnimal } from "@/lib/map-position";

export interface MapAnimal {
  id: number | string;
  name: string;
  species: string;
  classification?: string;
  owner: string;
  purok: string;
  vaccinated: boolean;
  status: string;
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

function speciesMarkerSvg(species: string): string {
  const paths = species === "Cat" ? CAT_MARKER_PATHS : DOG_MARKER_PATHS;
  const d = paths.map((p) => `<path d="${p}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
}

function markerHtml(color: string, species: string, approximate: boolean): string {
  const ring = approximate ? "border:2px dashed #fff;opacity:.8;" : "";
  return `<span style="background:${color};border-radius:50%;display:grid;place-items:center;width:26px;height:26px;box-sizing:border-box;${ring}">${speciesMarkerSvg(species)}</span>`;
}

function clusterHtml(colors: string[]): string {
  const colorCounts = new Map<string, number>();
  for (const color of colors) colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
  let position = 0;
  const segments = Array.from(colorCounts, ([color, count]) => {
    const start = (position / colors.length) * 100;
    position += count;
    const end = (position / colors.length) * 100;
    return `${color} ${start}% ${end}%`;
  });
  const count = colors.length;
  return `<span style="background:conic-gradient(${segments.join(",")});border:3px solid #fff;border-radius:50%;display:grid;place-items:center;width:36px;height:36px;box-sizing:border-box;box-shadow:0 1px 4px rgba(0,0,0,.35);"><span style="background:#fff;color:#294438;border-radius:50%;display:grid;place-items:center;width:23px;height:23px;font-weight:800;font-size:12px;">${count}</span></span>`;
}

type MapVaccinationCategory = "Vaccinated" | "Expiring soon" | "Expired" | "Unvaccinated";
type HeatPoint = { lat: number; lng: number; color: string };
const clusterMarkerColors = new WeakMap<L.Marker, string>();

function vaccinationCategory(animal: MapAnimal): MapVaccinationCategory {
  if (animal.status === "Expired") return "Expired";
  if (animal.status === "Due soon") return "Expiring soon";
  return animal.status === "Vaccinated" ? "Vaccinated" : "Unvaccinated";
}

function statusColor(category: MapVaccinationCategory): string {
  switch (category) {
    case "Vaccinated": return "#2f8065";
    case "Expiring soon": return "#f2c94c";
    case "Expired": return "#f28c28";
    case "Unvaccinated": return "#d64545";
  }
}

function heatColor(animal: MapAnimal): string {
  const category = vaccinationCategory(animal);
  if (category === "Unvaccinated") return "#d64545";
  if (category === "Expired") return "#f4c542";
  return "#2f9e66";
}

function hexToRgba(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function drawHeatmap(map: L.Map, canvas: HTMLCanvasElement, points: HeatPoint[]) {
  const size = map.getSize();
  const pixelRatio = Math.max(window.devicePixelRatio || 1, 1);
  const topLeft = map.containerPointToLayerPoint([0, 0]);
  L.DomUtil.setPosition(canvas, topLeft);
  canvas.width = Math.round(size.x * pixelRatio);
  canvas.height = Math.round(size.y * pixelRatio);
  canvas.style.width = `${size.x}px`;
  canvas.style.height = `${size.y}px`;

  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(pixelRatio, pixelRatio);
  context.clearRect(0, 0, size.x, size.y);
  context.globalCompositeOperation = "screen";

  const radius = 58;
  for (const point of points) {
    const location = map.latLngToLayerPoint([point.lat, point.lng]).subtract(topLeft);
    const gradient = context.createRadialGradient(location.x, location.y, 0, location.x, location.y, radius);
    gradient.addColorStop(0, hexToRgba(point.color, 0.58));
    gradient.addColorStop(0.38, hexToRgba(point.color, 0.3));
    gradient.addColorStop(1, hexToRgba(point.color, 0));
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(location.x, location.y, radius, 0, Math.PI * 2);
    context.fill();
  }
  context.globalCompositeOperation = "source-over";
}

function statusClass(category: MapVaccinationCategory): string {
  switch (category) {
    case "Vaccinated": return "status-good";
    case "Expiring soon": return "status-warn";
    case "Expired": return "status-overdue";
    case "Unvaccinated": return "status-danger";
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
  const deckMapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const mapLibreInstance = useRef<MapLibreMap | null>(null);
  const deckInstance = useRef<Deck<null> | null>(null);
  const markersLayer = useRef<L.MarkerClusterGroup | null>(null);
  const individualMarkersLayer = useRef<L.LayerGroup | null>(null);
  const purokSummaryLayer = useRef<L.LayerGroup | null>(null);
  const heatCanvas = useRef<HTMLCanvasElement | null>(null);
  const heatPoints = useRef<HeatPoint[]>([]);
  const showHeat = false;
  const showClusters = false;
  const [mapView, setMapView] = useState<"Purok summary" | "Animals" | "2.5D">("Purok summary");
  const [speciesFilter, setSpeciesFilter] = useState("All");
  const [classificationFilter, setClassificationFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [purokFilter, setPurokFilter] = useState("");
  const [mapSearch, setMapSearch] = useState("");
  const [selectedId, setSelectedId] = useState<MapAnimal["id"] | null>(null);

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
  const approximateCount = placed.filter((p) => p.approximate).length;

  useEffect(() => {
    const el = mapRef.current;
    if (!el || mapInstance.current) return;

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
    const primaryBasemap = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    const fallbackBasemap = L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
      subdomains: "abcd",
      maxZoom: 20,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    });
    primaryBasemap.on("tileerror", () => {
      if (usedFallbackBasemap) return;
      usedFallbackBasemap = true;
      map.removeLayer(primaryBasemap);
      fallbackBasemap.addTo(map);
    });
    primaryBasemap.addTo(map);

    const heatCanvasElement = L.DomUtil.create("canvas", "vaccitrack-heat-canvas");
    heatCanvasElement.setAttribute("aria-hidden", "true");
    map.getPanes().overlayPane.appendChild(heatCanvasElement);
    heatCanvas.current = heatCanvasElement;
    const redrawHeat = () => {
      if (heatCanvas.current) drawHeatmap(map, heatCanvas.current, heatPoints.current);
    };
    map.on("moveend zoomend resize", redrawHeat);
    individualMarkersLayer.current = L.layerGroup().addTo(map);
    purokSummaryLayer.current = L.layerGroup().addTo(map);
    markersLayer.current = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 28,
      spiderfyOnMaxZoom: true,
      iconCreateFunction: (cluster) => {
        const colors = cluster.getAllChildMarkers().map((marker) => clusterMarkerColors.get(marker) ?? "#2f8065");
        return L.divIcon({
          className: "animal-cluster",
          html: clusterHtml(colors),
          iconSize: [36, 36],
          iconAnchor: [18, 18],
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
      map.remove();
      mapInstance.current = null;
      markersLayer.current = null;
      individualMarkersLayer.current = null;
      purokSummaryLayer.current = null;
      heatCanvas.current = null;
      heatPoints.current = [];
    };
  }, []);

  useEffect(() => {
    const map = mapInstance.current;
    if (map) map.getContainer().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode]);

  const visiblePlaced = useMemo(() => {
    const term = mapSearch.trim().toLowerCase();
    return placed.filter(({ animal }) => {
      const classification = animal.classification ?? "Pet";
      const matchesSearch = !term || [animal.name, animal.owner, animal.purok, animal.species, classification].some((value) => String(value ?? "").toLowerCase().includes(term));
      const matchesSpecies = speciesFilter === "All" || animal.species === speciesFilter;
      const matchesClassification = classificationFilter === "All" || classification === classificationFilter;
      const matchesStatus = statusFilter === "All" || vaccinationCategory(animal) === statusFilter;
      const matchesPurok = !purokFilter.trim() || animal.purok.toLocaleLowerCase().includes(purokFilter.trim().toLocaleLowerCase());
      return matchesSearch && matchesSpecies && matchesClassification && matchesStatus && matchesPurok;
    });
  }, [placed, mapSearch, speciesFilter, classificationFilter, statusFilter, purokFilter]);

  const purokSummary = useMemo(() => {
    return puroks.map((purok) => {
      const normalizedPurok = normalizeName(purok.name);
      const list = visiblePlaced
        .map((placedAnimal) => placedAnimal.animal)
        .filter((animal) => normalizeName(animal.purok) === normalizedPurok);
      const never = list.filter((animal) => animal.status === "Not scheduled" || !animal.vaccinated).length;
      const expired = list.filter((animal) => animal.status === "Expired").length;
      const dueSoon = list.filter((animal) => animal.status === "Due soon").length;
      const current = list.filter((animal) => animal.status === "Vaccinated").length;
      return { purok, never, expired, dueSoon, current, total: list.length };
    }).sort((a, b) =>
      (b.never + b.expired) - (a.never + a.expired)
      || b.never - a.never
      || a.purok.name.localeCompare(b.purok.name)
    );
  }, [puroks, visiblePlaced]);

  useEffect(() => {
    const summary = purokSummaryLayer.current;
    if (!summary || !mapInstance.current) return;
    summary.clearLayers();
    if (mapView !== "Purok summary") return;

    for (const item of purokSummary) {
      const bad = item.never + item.expired;
      const size = bad ? Math.max(22, Math.round(12 * Math.sqrt(bad))) : 18;
      const cut = bad ? (item.never / bad) * 100 : 0;
      const fill = bad ? `conic-gradient(#d63e46 0 ${cut}%, #f08c2e ${cut}% 100%)` : "#2e9660";
      const icon = L.divIcon({
        className: "purok-summary-marker",
        html: `<div class="purok-summary-circle" style="width:${size}px;height:${size}px;background:${fill}" aria-label="${escapeHtml(item.purok.name)}: ${bad} unprotected animals"><span>${bad}</span></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      L.marker([item.purok.latitude, item.purok.longitude], { icon })
        .bindTooltip(`<strong>${escapeHtml(item.purok.name)}</strong><br/>Never vaccinated: ${item.never}<br/>Expired: ${item.expired}<br/>Due soon: ${item.dueSoon}<br/>Current: ${item.current}`)
        .on("click", () => mapInstance.current?.setView([item.purok.latitude, item.purok.longitude], 16))
        .addTo(summary);
    }
  }, [purokSummary, mapView]);

  useEffect(() => {
    if (mapView !== "2.5D" || mapLibreInstance.current || !deckMapRef.current) return;

    const container = deckMapRef.current;
    const map = new MapLibreMap({
      container,
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: [122.987, 10.6695],
      zoom: 14,
      pitch: 45,
      bearing: 0,
      maxBounds: [
        [ESTEFANIA_SEARCH_VIEWBOX.west, ESTEFANIA_SEARCH_VIEWBOX.south],
        [ESTEFANIA_SEARCH_VIEWBOX.east, ESTEFANIA_SEARCH_VIEWBOX.north],
      ],
    });
    map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
    mapLibreInstance.current = map;

    const canvas = document.createElement("canvas");
    canvas.className = "leaflet-deck-canvas";
    container.appendChild(canvas);
    const syncView = () => {
      const center = map.getCenter();
      deckInstance.current?.setProps({
        viewState: {
          longitude: center.lng,
          latitude: center.lat,
          zoom: map.getZoom(),
          pitch: map.getPitch(),
          bearing: map.getBearing(),
        },
      });
    };
    map.on("move", syncView);
    map.on("zoom", syncView);
    map.on("rotate", syncView);
    map.on("pitch", syncView);

    const deck = new Deck({
      canvas,
      parent: container,
      width: "100%",
      height: "100%",
      controller: false,
      viewState: { longitude: 122.987, latitude: 10.6695, zoom: 14, pitch: 45, bearing: 0 },
    });
    deckInstance.current = deck;
    const observer = new ResizeObserver(() => {
      map.resize();
      deck.setProps({ width: container.clientWidth, height: container.clientHeight });
    });
    observer.observe(container);
    map.resize();

    return () => {
      observer.disconnect();
      deck.finalize();
      deckInstance.current = null;
      map.remove();
      mapLibreInstance.current = null;
      container.querySelector(".leaflet-deck-canvas")?.remove();
    };
  }, [mapView]);

  useEffect(() => {
    const deck = deckInstance.current;
    if (!deck || mapView !== "2.5D") return;
    const neverData = purokSummary.filter((item) => item.never > 0);
    const expiredData = purokSummary.filter((item) => item.expired > 0);
    const coveredData = purokSummary.filter((item) => item.never + item.expired === 0);
    deck.setProps({
      getTooltip: ({ object }) => {
        if (!object) return null;
        const item = object as { purok: { name: string }; never: number; expired: number };
        return { text: `${item.purok.name}: ${item.never} never vaccinated, ${item.expired} expired` };
      },
      layers: [
        new ColumnLayer({
          id: "never-vaccinated-columns",
          data: neverData,
          diskResolution: 20,
          radius: 55,
          radiusUnits: "meters",
          elevationScale: 20,
          extruded: true,
          pickable: true,
          getPosition: (item) => [item.purok.longitude, item.purok.latitude],
          getElevation: (item) => item.never,
          getFillColor: [214, 62, 70],
        }),
        new ColumnLayer({
          id: "expired-vaccination-columns",
          data: expiredData,
          diskResolution: 20,
          radius: 55,
          radiusUnits: "meters",
          elevationScale: 20,
          extruded: true,
          pickable: true,
          getPosition: (item) => [item.purok.longitude, item.purok.latitude, item.never * 20],
          getElevation: (item) => item.expired,
          getFillColor: [240, 140, 46],
        }),
        new ScatterplotLayer({
          id: "protected-puroks",
          data: coveredData,
          radiusUnits: "meters",
          getRadius: 35,
          getPosition: (item) => [item.purok.longitude, item.purok.latitude],
          getFillColor: [46, 150, 96],
          pickable: true,
        }),
      ],
    });
  }, [purokSummary, mapView]);

  // Animal markers + blended vaccination-status heatmap
  useEffect(() => {
    const cluster = markersLayer.current;
    const individualMarkers = individualMarkersLayer.current;
    const map = mapInstance.current;
    const canvas = heatCanvas.current;
    if (!map || !cluster || !individualMarkers || !canvas) return;

    cluster.clearLayers();
    individualMarkers.clearLayers();
    canvas.style.display = showHeat && mapView === "Animals" ? "block" : "none";
    if (mapView !== "Animals") {
      if (canvas) canvas.style.display = "none";
      return;
    }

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

    const markers: L.Marker[] = [];
    const visibleHeatPoints: HeatPoint[] = [];
    for (const { animal, lat, lng, approximate } of visible) {
      const category = vaccinationCategory(animal);
      const color = statusColor(category);
      const classification = animal.classification ?? "Pet";

      const tooltip =
        `<strong>${escapeHtml(animal.name)}</strong><br/>${escapeHtml(animal.species)} · ${escapeHtml(animal.purok)}` +
        `<br/>${escapeHtml(classification)} · ${escapeHtml(animal.owner)}<br/><em>${escapeHtml(category)}</em>` +
        (approximate ? "<br/><small>Approximate position (purok center)</small>" : "");

      const marker = L.marker([lat, lng], {
        title: `${animal.name} — ${category}. Click to show details.`,
        icon: L.divIcon({
          className: "animal-marker",
          html: markerHtml(color, animal.species, approximate),
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
      }).bindTooltip(tooltip, { direction: "top" });
      clusterMarkerColors.set(marker, color);

      marker.on("click", () => {
        setSelectedId(animal.id);
        onAnimalSelectRef.current?.(animal.id);
      });
      markers.push(marker);

      if (showHeat) visibleHeatPoints.push({ lat, lng, color: heatColor(animal) });
    }
    heatPoints.current = visibleHeatPoints;
    if (showHeat) drawHeatmap(map, canvas, visibleHeatPoints);
    if (showClusters) {
      cluster.addLayers(markers);
    } else {
      markers.forEach((marker) => individualMarkers.addLayer(marker));
    }
  }, [placed, showHeat, showClusters, mapView, mapSearch, speciesFilter, classificationFilter, statusFilter, purokFilter]);

  const selectedPlaced = selectedId === null ? null : (placed.find((p) => p.animal.id === selectedId) ?? null);
  const selectedAnimal = selectedPlaced?.animal ?? null;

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
            {(["Purok summary", "Animals", "2.5D"] as const).map((view) => (
              <button
                type="button"
                key={view}
                aria-pressed={mapView === view}
                className={`leaflet-toggle${mapView === view ? " active" : ""}`}
                onClick={() => setMapView(view)}
              >
                {view}
              </button>
            ))}
          </div>
        )}
      </div>
      {(unplacedCount > 0 || approximateCount > 0) && (
        <div className="leaflet-map-note" role="status" style={{ padding: "6px 10px", fontSize: "0.85rem" }}>
          {approximateCount > 0 &&
            `${approximateCount} ${approximateCount === 1 ? "animal is" : "animals are"} shown at the purok center (dashed pin). `}
          {unplacedCount > 0 &&
            `${unplacedCount} ${unplacedCount === 1 ? "animal is" : "animals are"} not on the map because no valid location or purok was found.`}
        </div>
      )}
      <div ref={mapRef} className={`leaflet-map-canvas${mapView === "2.5D" ? " leaflet-map-canvas-hidden" : ""}`} />
      <div ref={deckMapRef} className={`leaflet-map-canvas leaflet-map-2d${mapView === "2.5D" ? " leaflet-map-canvas-visible" : ""}`} />
      {!pickMode && (
        <div className="leaflet-purok-panel">
          <div className="leaflet-purok-panel-heading">
            <div><strong>Purok priority</strong><span>Ranked by unprotected animals</span></div>
            <div className="leaflet-map-legend" role="list" aria-label="Vaccination status legend">
              <span role="listitem"><i style={{ background: "#2e9660" }} />Current</span>
              <span role="listitem"><i style={{ background: "#8cc665" }} />Due soon</span>
              <span role="listitem"><i style={{ background: "#f08c2e" }} />Expired</span>
              <span role="listitem"><i style={{ background: "#d63e46" }} />Never vaccinated</span>
            </div>
          </div>
          <ol className="leaflet-purok-list">
            {purokSummary.map((item) => (
              <li key={item.purok.id}>
                <button type="button" onClick={() => {
                  if (mapView === "2.5D") {
                    mapLibreInstance.current?.flyTo({ center: [item.purok.longitude, item.purok.latitude], zoom: 17, pitch: 45 });
                  } else {
                    mapInstance.current?.setView([item.purok.latitude, item.purok.longitude], 17);
                  }
                }}>
                  <span><strong>{item.purok.name}</strong><small>{item.never} never vaccinated, {item.expired} expired</small></span>
                  <b>{item.never + item.expired}</b>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {selectedAnimal && (
        <div className="leaflet-popup" role="region" aria-label={`${selectedAnimal.name} animal details`} aria-live="polite">
          <button type="button" aria-label="Close animal details" className="leaflet-popup-close" onClick={() => setSelectedId(null)}>×</button>
          <strong>{selectedAnimal.name}</strong>
          <span>{selectedAnimal.species} · {selectedAnimal.purok}</span>
          <span>{selectedAnimal.classification ?? "Pet"}</span>
          <span>{selectedAnimal.owner}</span>
          {selectedPlaced?.approximate && <span>Approximate position (purok center)</span>}
          <em className={`status ${statusClass(vaccinationCategory(selectedAnimal))}`}>
            <i />{vaccinationCategory(selectedAnimal)}
          </em>
          <dl className="leaflet-popup-details">
            <div><dt>Owner</dt><dd>{selectedAnimal.owner || "Not recorded"}</dd></div>
            <div><dt>Contact</dt><dd>{selectedAnimal.contact || "Not recorded"}</dd></div>
            <div><dt>Breed</dt><dd>{selectedAnimal.breed || "Not recorded"}</dd></div>
            <div><dt>Age</dt><dd>{selectedAnimal.age == null ? "Not recorded" : `${selectedAnimal.age} months`}</dd></div>
            <div><dt>Vaccine</dt><dd>{selectedAnimal.vaccineType || "Not recorded"}</dd></div>
            <div><dt>Last vaccinated</dt><dd>{formatMapDate(selectedAnimal.vaccineDate)}</dd></div>
            <div><dt>Next due</dt><dd>{formatMapDate(selectedAnimal.nextDueDate)}</dd></div>
          </dl>
        </div>
      )}
    </div>
  );
}
