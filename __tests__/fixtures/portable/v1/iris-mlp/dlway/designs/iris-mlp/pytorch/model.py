"""Golden fixture, hand-written to the portable format's spec: design "iris-mlp" (IR sha256 in dlway.json). The Phase 2 generator must
produce this file byte for byte from ir.json. state_dict() keys are exactly the `parameters` names of ir.json."""
import torch.nn as nn
import torch.nn.functional as F


class IrisMlp(nn.Module):
    def __init__(self):
        super().__init__()
        self.fc1 = nn.Linear(4, 8)
        self.fc2 = nn.Linear(8, 3)

    def forward(self, x):
        x = self.fc1(x)
        x = F.relu(x)  # fc1_act
        x = self.fc2(x)
        return F.softmax(x, dim=-1)  # fc2_act: the output is probabilities, so the loss is NLLLoss on their log
