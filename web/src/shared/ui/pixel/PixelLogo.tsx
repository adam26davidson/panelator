import logo from "../../../../../assets/brand/panelator/logo.svg?raw";
import "./logo.css";

/** Keep the artwork in the single recolorable brand asset. The SVG owns its accessible name. */
export function PixelLogo() {
  return (
    <span className="px-logo" dangerouslySetInnerHTML={{ __html: logo }} />
  );
}
