import { Addon } from "./addon";

if (typeof Zotero !== "undefined") {
  Zotero.Prism = new Addon();
}
