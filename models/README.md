# voice.onnx

How a voice sounds, as 512 numbers. Used by `src/lib/server/voice-print.ts` to notice when someone in a new recording sounds like someone already named.

- **Model:** CAM++ with large-margin fine-tuning, trained on VoxCeleb by the WeSpeaker project
- **Source:** [Wespeaker/wespeaker-voxceleb-campplus-LM](https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus-LM), file `voxceleb_CAM++_LM.onnx`, unchanged
- **SHA-256:** `1068e4ac3a76bb9c769e6816ef30bf89363f6e966f1d938210cb8ed4038f8e93`
- **License:** Apache-2.0, as stated by its publisher ([text](https://www.apache.org/licenses/LICENSE-2.0))
