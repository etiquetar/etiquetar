import type { LabelSource } from "../config/index.js";
import type { LabelValue } from "./labelValue.js";

/** A matched label and the source it came from. */
export interface Label {
    /** The change this label requests. */
    value: LabelValue;
    /** Where the label was read from. */
    origin: LabelSource;
    /** Raw label name, kept for diagnostics. */
    id: string;
}
