### same backend, run twice (20 comparisons)

largest final-loss difference 0 (0% of the first), largest accuracy difference 0, largest held-out accuracy difference 0, least agreement 1.0000, largest per-epoch loss difference 0%

| family | left | right | loss diff | loss diff % | accuracy diff | held-out diff | agreement |
|---|---|---|---|---|---|---|---|
| dense | rtx3050 webgl | rtx3050 webgl | 0 | 0 | 0 | 0 | 1.0000 |
| dense | rtx3050 webgpu | rtx3050 webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| cnn | rtx3050 webgl | rtx3050 webgl | 0 | 0 | 0 | 0 | 1.0000 |
| cnn | rtx3050 webgpu | rtx3050 webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| lstm | rtx3050 webgl | rtx3050 webgl | 0 | 0 | 0 | 0 | 1.0000 |
| lstm | rtx3050 webgpu | rtx3050 webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| autoencoder | rtx3050 webgl | rtx3050 webgl | 0 | 0 | n/a | n/a | n/a |
| autoencoder | rtx3050 webgpu | rtx3050 webgpu | 0 | 0 | n/a | n/a | n/a |
| resnet | rtx3050 webgl | rtx3050 webgl | 0 | 0 | 0 | 0 | 1.0000 |
| resnet | rtx3050 webgpu | rtx3050 webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| dense | intel-uhd webgl | intel-uhd webgl | 0 | 0 | 0 | 0 | 1.0000 |
| dense | intel-uhd webgpu | intel-uhd webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| cnn | intel-uhd webgl | intel-uhd webgl | 0 | 0 | 0 | 0 | 1.0000 |
| cnn | intel-uhd webgpu | intel-uhd webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| resnet | intel-uhd webgl | intel-uhd webgl | 0 | 0 | 0 | 0 | 1.0000 |
| resnet | intel-uhd webgpu | intel-uhd webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| lstm | intel-uhd webgl | intel-uhd webgl | 0 | 0 | 0 | 0 | 1.0000 |
| lstm | intel-uhd webgpu | intel-uhd webgpu | 0 | 0 | 0 | 0 | 1.0000 |
| autoencoder | intel-uhd webgl | intel-uhd webgl | 0 | 0 | n/a | n/a | n/a |
| autoencoder | intel-uhd webgpu | intel-uhd webgpu | 0 | 0 | n/a | n/a | n/a |

### same backend, different device (20 comparisons)

largest final-loss difference 0.0053 (99.49% of the first), largest accuracy difference 8.3e-4, largest held-out accuracy difference 0, least agreement 1.0000, largest per-epoch loss difference 99.49%

| family | left | right | loss diff | loss diff % | accuracy diff | held-out diff | agreement |
|---|---|---|---|---|---|---|---|
| dense | rtx3050 webgl | intel-uhd webgl | 6.0e-8 | 4.5e-5 | 1.2e-7 | 0 | 1.0000 |
| dense | rtx3050 webgl | intel-uhd webgl | 6.0e-8 | 4.5e-5 | 1.2e-7 | 0 | 1.0000 |
| cnn | rtx3050 webgl | intel-uhd webgl | 4.7e-8 | 0.05 | 6.0e-8 | 0 | 1.0000 |
| cnn | rtx3050 webgl | intel-uhd webgl | 4.7e-8 | 0.05 | 6.0e-8 | 0 | 1.0000 |
| resnet | rtx3050 webgl | intel-uhd webgl | 3.3e-8 | 0.00 | 6.0e-8 | 0 | 1.0000 |
| resnet | rtx3050 webgl | intel-uhd webgl | 3.3e-8 | 0.00 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 webgl | intel-uhd webgl | 0.0053 | 99.49 | 8.3e-4 | 0 | 1.0000 |
| lstm | rtx3050 webgl | intel-uhd webgl | 0.0053 | 99.49 | 8.3e-4 | 0 | 1.0000 |
| autoencoder | rtx3050 webgl | intel-uhd webgl | 5.2e-8 | 2.7e-4 | n/a | n/a | n/a |
| autoencoder | rtx3050 webgl | intel-uhd webgl | 5.2e-8 | 2.7e-4 | n/a | n/a | n/a |
| dense | rtx3050 webgpu | intel-uhd webgpu | 6.0e-8 | 4.4e-5 | 1.2e-7 | 0 | 1.0000 |
| dense | rtx3050 webgpu | intel-uhd webgpu | 6.0e-8 | 4.4e-5 | 1.2e-7 | 0 | 1.0000 |
| cnn | rtx3050 webgpu | intel-uhd webgpu | 3.9e-8 | 0.57 | 6.0e-8 | 0 | 1.0000 |
| cnn | rtx3050 webgpu | intel-uhd webgpu | 3.9e-8 | 0.57 | 6.0e-8 | 0 | 1.0000 |
| resnet | rtx3050 webgpu | intel-uhd webgpu | 4.7e-8 | 0.00 | 6.0e-8 | 0 | 1.0000 |
| resnet | rtx3050 webgpu | intel-uhd webgpu | 4.7e-8 | 0.00 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 webgpu | intel-uhd webgpu | 1.9e-4 | 13.72 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 webgpu | intel-uhd webgpu | 1.9e-4 | 13.72 | 6.0e-8 | 0 | 1.0000 |
| autoencoder | rtx3050 webgpu | intel-uhd webgpu | 2.0e-5 | 0.11 | n/a | n/a | n/a |
| autoencoder | rtx3050 webgpu | intel-uhd webgpu | 2.0e-5 | 0.11 | n/a | n/a | n/a |

### different backend, same device (27 comparisons)

largest final-loss difference 0.0093 (1364.01% of the first), largest accuracy difference 0.0017, largest held-out accuracy difference 0, least agreement 0.9750, largest per-epoch loss difference 1364.01%

| family | left | right | loss diff | loss diff % | accuracy diff | held-out diff | agreement |
|---|---|---|---|---|---|---|---|
| dense | rtx3050 cpu | rtx3050 wasm | 1.5e-8 | 1.1e-5 | 0 | 0 | 1.0000 |
| dense | rtx3050 cpu | rtx3050 webgl | 0.0024 | 1.79 | 0.0017 | 0 | 0.9750 |
| dense | rtx3050 cpu | rtx3050 webgpu | 4.5e-8 | 3.3e-5 | 1.2e-7 | 0 | 1.0000 |
| dense | rtx3050 wasm | rtx3050 webgl | 0.0024 | 1.79 | 0.0017 | 0 | 0.9750 |
| dense | rtx3050 wasm | rtx3050 webgpu | 6.0e-8 | 4.4e-5 | 1.2e-7 | 0 | 1.0000 |
| dense | rtx3050 webgl | rtx3050 webgpu | 0.0024 | 1.82 | 0.0017 | 0 | 0.9750 |
| cnn | rtx3050 cpu | rtx3050 webgl | 9.3e-5 | 1364.01 | 6.0e-8 | 0 | 1.0000 |
| cnn | rtx3050 cpu | rtx3050 webgpu | 4.7e-8 | 0.69 | 6.0e-8 | 0 | 1.0000 |
| cnn | rtx3050 webgl | rtx3050 webgpu | 9.3e-5 | 93.22 | 0 | 0 | 1.0000 |
| lstm | rtx3050 cpu | rtx3050 wasm | 7.4e-6 | 0.54 | 0 | 0 | 1.0000 |
| lstm | rtx3050 cpu | rtx3050 webgl | 0.0039 | 280.33 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 cpu | rtx3050 webgpu | 1.1e-5 | 0.78 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 wasm | rtx3050 webgl | 0.0039 | 282.38 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 wasm | rtx3050 webgpu | 1.8e-5 | 1.33 | 6.0e-8 | 0 | 1.0000 |
| lstm | rtx3050 webgl | rtx3050 webgpu | 0.0039 | 73.50 | 0 | 0 | 1.0000 |
| autoencoder | rtx3050 cpu | rtx3050 wasm | 3.0e-8 | 1.6e-4 | n/a | n/a | n/a |
| autoencoder | rtx3050 cpu | rtx3050 webgl | 1.8e-4 | 0.93 | n/a | n/a | n/a |
| autoencoder | rtx3050 cpu | rtx3050 webgpu | 9.3e-9 | 4.9e-5 | n/a | n/a | n/a |
| autoencoder | rtx3050 wasm | rtx3050 webgl | 1.8e-4 | 0.93 | n/a | n/a | n/a |
| autoencoder | rtx3050 wasm | rtx3050 webgpu | 2.0e-8 | 1.1e-4 | n/a | n/a | n/a |
| autoencoder | rtx3050 webgl | rtx3050 webgpu | 1.8e-4 | 0.94 | n/a | n/a | n/a |
| resnet | rtx3050 webgl | rtx3050 webgpu | 2.4e-5 | 0.93 | 0 | 0 | 1.0000 |
| dense | intel-uhd webgl | intel-uhd webgpu | 0.0024 | 1.82 | 0.0017 | 0 | 0.9750 |
| cnn | intel-uhd webgl | intel-uhd webgpu | 9.3e-5 | 93.18 | 0 | 0 | 1.0000 |
| resnet | intel-uhd webgl | intel-uhd webgpu | 2.4e-5 | 0.93 | 0 | 0 | 1.0000 |
| lstm | intel-uhd webgl | intel-uhd webgpu | 0.0093 | 88.54 | 8.3e-4 | 0 | 1.0000 |
| autoencoder | intel-uhd webgl | intel-uhd webgpu | 1.6e-4 | 0.83 | n/a | n/a | n/a |
