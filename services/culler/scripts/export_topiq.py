"""Exports pyiqa's TOPIQ aesthetic model (topiq_iaa_res50, trained on AVA) to ONNX.

Runs once in the Docker build (a stage with PyTorch and pyiqa); the image itself only gets the
.onnx file and runs it with onnxruntime. Input: RGB in [0, 1], NCHW float32, the shorter side
already resized to 384 and both sides a multiple of 32 (see features/aesthetic.py). Output: the
AVA mean score, 1-10.

    python scripts/export_topiq.py <weights.pth> <out.onnx>

The weights are the file pyiqa itself downloads (cfanet_iaa_ava_res50-3cd62bb3.pth), fetched and
checked against its pinned hash by `culler fetch-models --export`.
"""

from __future__ import annotations

import sys

import numpy as np
import torch

SIDES = ((384, 576), (576, 384), (384, 512), (384, 672), (384, 384))


class Scorer(torch.nn.Module):
    def __init__(self, net: torch.nn.Module):
        super().__init__()
        self.net = net

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x).reshape(-1)


class _ExportFunctional:
    """torch.nn.functional for topiq_arch during the export.

    CFANet pools each ResNet level down to the last one's size with adaptive_avg_pool2d, which ONNX
    can't export when the image size varies. With both sides a multiple of 32, every level is exactly
    8, 4 or 2 times the last one's size, for any photo: the same as a fixed average pool."""

    def __getattr__(self, name):
        return getattr(torch.nn.functional, name)

    @staticmethod
    def adaptive_avg_pool2d(x: torch.Tensor, size) -> torch.Tensor:
        # By the channel count, which ResNet level this is (its stride), so the factor is a constant
        # of the graph rather than something worked out from the photo's size.
        k = 32 // _STRIDE_BY_CHANNELS[int(x.shape[1])]
        return torch.nn.functional.avg_pool2d(x, k, k)


# timm's resnet50 with features_only: channels of each level, and its stride.
_STRIDE_BY_CHANNELS = {64: 2, 256: 4, 512: 8, 1024: 16, 2048: 32}


def build(weights: str) -> torch.nn.Module:
    import pyiqa.archs.topiq_arch as topiq_arch
    from pyiqa.archs.topiq_arch import CFANet

    topiq_arch.F = _ExportFunctional()

    # The options of pyiqa's 'topiq_iaa_res50' (default_model_configs.py), without its resize:
    # that happens before the model, in OpenCV.
    net = CFANet(
        semantic_model_name="resnet50",
        model_name="cfanet_iaa_ava_res50",
        backbone_pretrain=False,
        use_ref=False,
        inter_dim=512,
        num_heads=8,
        num_class=10,
        pretrained=False,
        pretrained_model_path=weights,
        test_img_size=None,
    )
    return Scorer(net).eval()


def main(weights: str, out: str) -> None:
    import onnxruntime as ort

    model = build(weights)
    torch.manual_seed(0)
    example = torch.rand(1, 3, 384, 576)
    with torch.no_grad():
        torch.onnx.export(
            model,
            (example,),
            out,
            input_names=["image"],
            output_names=["score"],
            dynamic_shapes={"x": {2: torch.export.Dim("height"), 3: torch.export.Dim("width")}},
            opset_version=18,
            dynamo=True,
            external_data=False,
        )
    # The exported graph must give pyiqa's own scores at every shape it will see.
    session = ort.InferenceSession(out, providers=["CPUExecutionProvider"])
    for h, w in SIDES:
        x = torch.rand(1, 3, h, w)
        with torch.no_grad():
            want = float(model(x)[0])
        got = float(session.run(None, {"image": x.numpy()})[0][0])
        print(f"{h}x{w}: torch {want:.4f} onnx {got:.4f}")
        if not np.isclose(got, want, atol=1e-3):
            raise SystemExit(f"{h}x{w}: ONNX gives {got}, PyTorch {want}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
