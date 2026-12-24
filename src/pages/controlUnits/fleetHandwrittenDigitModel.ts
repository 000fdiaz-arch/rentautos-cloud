// CNTK MNIST CNN from the ONNX Model Zoo. Provenance and upstream license:
// public/licenses/panapass-handwriting-model.txt.
// A small local model: two convolutions, max pooling and a ten-class output.
type DigitModel = {
  first: Float32Array; firstBias: Float32Array;
  second: Float32Array; secondBias: Float32Array;
  output: Float32Array; outputBias: Float32Array;
};

export function decodeHandwrittenDigitModel(weights: Float32Array): DigitModel {
  if (weights.length !== 5994 || weights.some(value => !Number.isFinite(value))) throw new Error("Modelo de dígitos no válido.");
  return {
    first: weights.subarray(0, 200), firstBias: weights.subarray(200, 208),
    second: weights.subarray(208, 3408), secondBias: weights.subarray(3408, 3424),
    output: weights.subarray(3424, 5984), outputBias: weights.subarray(5984)
  };
}

let modelPromise: Promise<DigitModel> | undefined;
export function loadHandwrittenDigitModel(): Promise<DigitModel> {
  return modelPromise ??= (async () => {
    try {
      const response = await fetch(new URL("./fleetHandwrittenDigitWeights.bin", import.meta.url));
      if (!response.ok) throw new Error("No se pudo cargar el lector de números manuscritos.");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== 5994 * 4) throw new Error("Modelo de dígitos incompleto.");
      const view = new DataView(bytes);
      return decodeHandwrittenDigitModel(Float32Array.from({ length: 5994 }, (_, index) => view.getFloat32(index * 4, true)));
    } catch (error) { modelPromise = undefined; throw error; }
  })();
}

function convolution(input: Float32Array, size: number, channels: number, outputs: number, weights: Float32Array, bias: Float32Array): Float32Array {
  const result = new Float32Array(outputs * size * size);
  for (let output = 0; output < outputs; output++) {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let value = bias[output];
      for (let channel = 0; channel < channels; channel++) {
        for (let ky = 0; ky < 5; ky++) for (let kx = 0; kx < 5; kx++) {
          const iy = y + ky - 2, ix = x + kx - 2;
          if (iy >= 0 && iy < size && ix >= 0 && ix < size) {
            value += input[(channel * size + iy) * size + ix] * weights[((output * channels + channel) * 5 + ky) * 5 + kx];
          }
        }
      }
      result[(output * size + y) * size + x] = Math.max(0, value);
    }
  }
  return result;
}

function maxPool(input: Float32Array, size: number, channels: number, kernel: number): Float32Array {
  const nextSize = Math.floor(size / kernel), result = new Float32Array(channels * nextSize * nextSize);
  for (let channel = 0; channel < channels; channel++) {
    for (let y = 0; y < nextSize; y++) for (let x = 0; x < nextSize; x++) {
      let value = 0;
      for (let ky = 0; ky < kernel; ky++) for (let kx = 0; kx < kernel; kx++) {
        value = Math.max(value, input[(channel * size + y * kernel + ky) * size + x * kernel + kx]);
      }
      result[(channel * nextSize + y) * nextSize + x] = value;
    }
  }
  return result;
}

export function handwrittenDigitScores(input: Float32Array, model: DigitModel): Float32Array {
  if (input.length !== 784 || input.some(value => !Number.isFinite(value))) throw new Error("Imagen de dígito no válida.");
  const first = maxPool(convolution(input, 28, 1, 8, model.first, model.firstBias), 28, 8, 2);
  const second = maxPool(convolution(first, 14, 8, 16, model.second, model.secondBias), 14, 16, 3);
  const scores = new Float32Array(model.outputBias);
  for (let digit = 0; digit < 10; digit++) {
    let value = scores[digit];
    for (let index = 0; index < second.length; index++) value += second[index] * model.output[index * 10 + digit];
    scores[digit] = value;
  }
  return scores;
}

export function predictHandwrittenDigit(input: Float32Array, model: DigitModel): { digit: string; confidence: number } {
  const scores = handwrittenDigitScores(input, model), max = Math.max(...scores);
  const probabilities = Array.from(scores, score => Math.exp(score - max)), sum = probabilities.reduce((a, b) => a + b, 0);
  return { digit: String(scores.indexOf(max)), confidence: Math.max(...probabilities) / sum };
}
