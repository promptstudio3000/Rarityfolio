"""Shared helpers for the identification-track experiments. Imports the scan-service code read-only (no .pyc written)."""
import sys, os, io, json, time
sys.dont_write_bytecode = True
REPO = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR'
sys.path.insert(0, REPO + '/deploy/scan-service')
import numpy as np
from PIL import Image, ImageOps, ImageFilter, ImageEnhance
import cc_onnx
from cc_onnx import OnnxScanner, portrait_rolls, straighten, Matcher, NumberReader, Detector
from cc_decide import decide, twins_of, load, Catalog, MIN_VOTES
CC = REPO + '/runtime/scan-ml/cardcorpus'
OUT = os.path.dirname(os.path.abspath(__file__)) + '/out'
MAN = json.load(open(REPO + '/runtime/scan-testset/manifest.json'))

def scanner(threads=3, fp16=None):
    return OnnxScanner(CC + '/onnx', CC, CC + '/catalog-cc.npz', REPO, fp16=fp16, threads=threads)

def jpeg(img, q):
    b = io.BytesIO(); img.save(b, 'JPEG', quality=q); b.seek(0)
    return Image.open(b).convert('RGB'), b.getbuffer().nbytes
