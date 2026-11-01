"""Golden fixture, hand-written to the portable format's spec: design "digits-cnn" (IR sha256 in dlway.json). The Phase 2 generator must
produce this file byte for byte from ir.json. state_dict() keys are exactly the `parameters` names of ir.json. The model takes NCHW: the runner
reshapes the 64 stored columns, row-major, into [N, 1, 8, 8] (for one channel that is also the stored NHWC order)."""
import torch.nn as nn
import torch.nn.functional as F


class DigitsCnn(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(1, 4, kernel_size=3, stride=1, padding=1)
        self.pool1 = nn.MaxPool2d(kernel_size=2, stride=2)
        self.flat = nn.Flatten()
        self.fc = nn.Linear(64, 10)

    def forward(self, x):
        x = self.conv1(x)
        x = F.relu(x)  # conv1_act
        x = self.pool1(x)
        x = self.flat(x)  # C*H*W order
        x = self.fc(x)
        return F.softmax(x, dim=-1)  # fc_act: the output is probabilities, so the loss is NLLLoss on their log
