// What a bundle says about itself: `dlway.json`, at the root of every bundle. The runtime reads it to find the model and
// its signature; the check engine reads it to find the test cases. Deliberately free of timestamps and run ids, so the
// same model built the same way always has the same manifest, and so the same hash.
//
// Types only: the runtime that ships in a bundle imports this file.

import type { ModelSignature } from "../signature/types";

export const BUNDLE_FORMAT_VERSION = 1 as const;

/** The file at the root of a bundle that holds this manifest. */
export const MANIFEST_PATH = "dlway.json";

export interface BundleFileEntry {
  /** Path inside the bundle, with forward slashes. */
  path: string;
  size: number;
  /** "sha256-<hex>" of the file's bytes. */
  hash: string;
}

export interface BundleManifest {
  formatVersion: typeof BUNDLE_FORMAT_VERSION;
  kind: "dlway-bundle";
  /** What the bundle is called (a page title, a file name stem). */
  name: string;
  model: {
    /** Standard TF.js layers format: loadable with `tf.loadLayersModel` without DLWAY. */
    format: "tfjs-layers";
    /** Path of the model's `model.json` inside the bundle. */
    url: string;
    /** The model's own name. */
    name: string;
  };
  signature: ModelSignature;
  runtime: {
    /** Which build of the DLWAY runtime the bundle carries. */
    version: string;
    backend: "tfjs";
    /** The TF.js the bundle's page loads, and the hash its script tag is held to. */
    tfjs: { version: string; url: string; integrity: string };
  };
  /** The sample inputs, with the outputs the Studio got for them, that any copy of the bundle must reproduce. */
  tests?: { url: string; count: number };
  /** Every file but this one. */
  files: BundleFileEntry[];
}

/** One sample the Studio ran, for a copy of the bundle to run again. */
export type BundleTestCase =
  /** A table row, by field name. */
  | { kind: "values"; label: string; values: Record<string, number | string | boolean>; expected: number[][] }
  /** A text. */
  | { kind: "text"; label: string; text: string; expected: number[][] }
  /** Zeros through the model's own input, for a model a person cannot make a sample for (pictures, encoded inputs). */
  | { kind: "zeros"; label: string; shape: number[]; expected: number[][] };

export interface BundleTestFile {
  formatVersion: 1;
  /** How far a copy's answer may be from the expected one: `abs + rel × |expected|`. A GPU may round differently from a CPU. */
  tolerance: { abs: number; rel: number };
  cases: BundleTestCase[];
}
