"""Deterministic procedural 3D heightfield generator for terrain worlds."""
from __future__ import annotations

import math
from typing import List


def generate_heightfield_grid(
    size: int = 32,
    amplitude: float = 120.0,
    ridge_scale: float = 0.25,
) -> List[List[float]]:
    """Return a deterministic size x size height grid suitable for UE5/Blender terrain."""
    if size < 2 or size > 512:
        raise ValueError("Heightfield grid size must be between 2 and 512.")
    grid: List[List[float]] = []
    center = (size - 1) / 2.0
    for y in range(size):
        row: List[float] = []
        for x in range(size):
            nx = (x - center) / max(center, 1.0)
            ny = (y - center) / max(center, 1.0)
            radial = math.sqrt(nx * nx + ny * ny)
            ridge = max(0.0, radial - 0.45) ** 1.6
            wave = math.sin(x * ridge_scale) * math.cos(y * ridge_scale)
            height = round((ridge * amplitude) + (wave * amplitude * 0.12), 3)
            row.append(height)
        grid.append(row)
    return grid
