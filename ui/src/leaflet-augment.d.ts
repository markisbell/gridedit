// Augment (not replace) the leaflet types: the polylineoffset plugin adds a
// pixel `offset` option, perpendicular to the line's digitizing direction.
import "leaflet";

declare module "leaflet" {
  interface PolylineOptions {
    offset?: number;
  }
}
