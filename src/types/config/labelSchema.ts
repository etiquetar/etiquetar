import { z } from "zod";

/** A non-empty GitHub label used by the version workflow. */
export const labelSchema = z.string().min(1, "a version label must not be empty");
