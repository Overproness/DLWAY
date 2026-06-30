import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { column: string; channelMeans?: number[]; channelStds?: number[]; }
interface State { channelMeans: number[]; channelStds: number[]; }

// ImageNet defaults (RGB)
const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD  = [0.229, 0.224, 0.225];

const imageNormalize: Transform<Params, State> = {
  id: "image-normalize",
  name: "Image Channel Normalization",
  category: "imaging",
  priority: 8,
  description: "Per-channel mean/std normalization. Defaults to ImageNet statistics.",
  workerRequired: true,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Image column", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      channelMeans: { type: "string", label: "Channel means (JSON array, omit for ImageNet defaults)" },
      channelStds: { type: "string", label: "Channel stds (JSON array, omit for ImageNet defaults)" },
    },
    required: ["column"],
  },

  fit(_df: DataFrame, params: Params): State {
    return {
      channelMeans: params.channelMeans ?? IMAGENET_MEAN,
      channelStds: params.channelStds ?? IMAGENET_STD,
    };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };
    return {
      df,
      diagnostics: [
        `image-normalize: mean=[${state.channelMeans.map(v => v.toFixed(3)).join(", ")}] std=[${state.channelStds.map(v => v.toFixed(3)).join(", ")}]; applied at pixel-decode time`,
      ],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    return `mean=[${state.channelMeans.map(v => v.toFixed(3)).join(",")}]`;
  },
};

registerTransform(imageNormalize);
export { imageNormalize, IMAGENET_MEAN, IMAGENET_STD };
