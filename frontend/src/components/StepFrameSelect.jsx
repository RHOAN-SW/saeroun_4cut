import React, { useEffect, useMemo, useRef, useState } from 'react';
import styled from '@emotion/styled';
import { prepareJaw, retouchFaces } from '../utils/jaw';
import { compose, loadImage, FRAME_OPTIONS } from '../utils/composer';

const Screen = styled.div`
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
`;

const PreviewArea = styled.div`
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: 10px 18px 12px;

  canvas {
    height: 100%;
    width: auto;
    aspect-ratio: 9 / 16;
    object-fit: contain;
    max-height: 750px;
    max-width: 100%;
    border: 1px solid #c8cdd2;
    background: #fff;
  }
`;

const Controls = styled.section`
  flex: 0 0 auto;
  border-top: 1px solid #e5e8eb;
  background: #fff;
`;

const Tabs = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid #e5e8eb;
`;

const Tab = styled.button`
  position: relative;
  height: 48px;
  border: 0;
  background: transparent;
  color: ${({ $active, theme }) => $active ? theme.colors.text : theme.colors.secondaryText};
  font: inherit;
  font-size: 15px;
  font-weight: 700;

  &::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: ${({ $active }) => $active ? '#111' : 'transparent'};
  }
`;

const OptionPanel = styled.div`
  padding: 12px 20px 14px;
`;

const AllPill = styled.span`
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 13px;
  border-radius: 2px;
  background: #000;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
`;

const CircleRow = styled.div`
  display: flex;
  gap: 14px;
  margin-top: 12px;
  overflow-x: auto;
  padding: 2px 2px 5px;
`;

const CircleOption = styled.button`
  position: relative;
  flex: 0 0 50px;
  width: 50px;
  height: 50px;
  overflow: hidden;
  padding: 0;
  border: 2px solid ${({ $selected }) => $selected ? '#111' : '#b8bec5'};
  border-radius: 50%;
  background: ${({ $background }) => $background};
  outline: none;
  transition: transform 120ms ease;

  &:active { transform: scale(.94); }
  img { width: 100%; height: 100%; object-fit: cover; }
`;

const Footer = styled.div`
  flex: 0 0 auto;
  padding: 8px 20px calc(16px + env(safe-area-inset-bottom));
`;

const NextButton = styled.button`
  width: 100%;
  min-height: 56px;
  border: 0;
  border-radius: 4px;
  background: #000;
  color: #fff;
  font: inherit;
  font-size: 16px;
  font-weight: 700;
  transition: transform 120ms ease;
  &:disabled { opacity: .45; }
  &:active { transform: scale(.985); }
`;

async function correctPhotos(photos, level, landmarks, signal) {
  if (!level) return { images: photos };
  const detector = await prepareJaw();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const images = [];
  let matched = 0;
  for (const src of photos) {
    signal.throwIfAborted();
    const image = await loadImage(src);
    signal.throwIfAborted();
    canvas.width = image.width;
    canvas.height = image.height;
    ctx.drawImage(image, 0, 0);
    if (!landmarks.has(src)) landmarks.set(src, detector.detect(canvas).faceLandmarks);
    const faces = landmarks.get(src);
    if (retouchFaces(ctx, faces, level)) {
      images.push(canvas.toDataURL('image/jpeg', .96));
      matched++;
    } else {
      images.push(src);
    }
  }
  canvas.width = canvas.height = 0;
  return { images, matched };
}

export default function StepFrameSelect({ photos, selectedFrame, defaultLevel, onSelect, onNext, onBack }) {
  const canvasRef = useRef(null);
  const [activeTab, setActiveTab] = useState('frame');
  const [level, setLevel] = useState(defaultLevel);
  const landmarks = useRef(new Map());
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const [rendered, setRendered] = useState(null);
  const request = useMemo(() => ({ photos, level }), [photos, level]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const fallback = () => {
      if (signal.aborted) return;
      controller.abort();
      setResult({ request, images: photos, failed: true });
    };
    const timer = setTimeout(fallback, 15000);
    correctPhotos(photos, level, landmarks.current, signal).then(data => {
      if (!signal.aborted) setResult({ request, ...data });
    }).catch(fallback).finally(() => clearTimeout(timer));
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [request, photos, level]);

  useEffect(() => {
    if (result?.request !== request) return;
    let active = true;
    const buffer = document.createElement('canvas');
    let photosReady = false;
    const paint = () => {
      if (!active) return;
      const canvas = canvasRef.current;
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvas.getContext('2d').drawImage(buffer, 0, 0);
    };
    compose(buffer, result.images, selectedFrame, 'original', () => {
      paint();
      photosReady = true;
    }).then(() => {
      if (!active) return;
      paint();
      setRendered({ result, selectedFrame });
    }).catch(() => {
      if (active) setRendered({ result, selectedFrame, error: photosReady ? 'frame' : 'photos' });
    }).finally(() => { buffer.width = buffer.height = 0; });
    return () => { active = false; };
  }, [result, request, selectedFrame, retry]);

  const busy = result?.request !== request || rendered?.result !== result || rendered?.selectedFrame !== selectedFrame;
  const status = busy ? (level ? '얼굴 보정 중…' : '미리보기 준비 중…')
    : rendered.error === 'frame' ? '프레임을 불러오지 못했어요. 사진은 그대로 있어요.'
    : rendered.error ? '사진을 불러오지 못했어요. 다시 시도해 주세요.'
    : result.failed ? '보정을 불러오지 못해 원본을 사용해요.'
    : level && !result.matched ? '보정할 수 있는 얼굴이 없어 원본을 사용해요.'
    : level ? `사진 ${result.matched}장에 얼굴 보정 적용 · ${['', '하', '중', '상'][level]}` : '';

  return (
    <Screen>
      <div className="topbar">
        <button className="back-btn" onClick={onBack} aria-label="사진 다시 선택하기">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <span className="title">프레임 선택</span>
        <div style={{ width: 32 }} />
      </div>

      <PreviewArea><canvas ref={canvasRef} aria-label="프레임 미리보기" /></PreviewArea>

      <Controls>
        <Tabs>
          <Tab $active={activeTab === 'frame'} onClick={() => setActiveTab('frame')}>프레임</Tab>
          <Tab $active={activeTab === 'jaw'} onClick={() => setActiveTab('jaw')}>AI 얼굴 보정</Tab>
        </Tabs>
        <OptionPanel>
          <div role="status" style={{ minHeight: 28, fontSize: 13 }}>
            {status || (activeTab === 'frame' ? <AllPill>전체</AllPill> : '눈·볼·턱선과 피부결을 함께 보정해요.')}
          </div>
          {activeTab === 'frame' ? (
            <CircleRow>
              {FRAME_OPTIONS.map(option => (
                <CircleOption key={option.id} type="button"
                  $selected={selectedFrame === option.id} $background={option.color}
                  onClick={() => onSelect(option.id)}
                  aria-label={option.name} aria-pressed={selectedFrame === option.id}>
                  <img src={option.preview} alt="" />
                </CircleOption>
              ))}
            </CircleRow>
          ) : (
            <div className="jaw-options" style={{ marginTop: 12, marginBottom: 5 }}>
              {['끄기', '하', '중', '상'].map((label, value) => (
                <button key={label} type="button" aria-pressed={level === value}
                  onClick={() => setLevel(value)}>{label}</button>
              ))}
            </div>
          )}
        </OptionPanel>
      </Controls>

      <Footer>
        {!busy && rendered.error ? (
          <NextButton onClick={() => { setRendered(null); setRetry(n => n + 1); }}>
            다시 불러오기
          </NextButton>
        ) : (
          <NextButton disabled={busy} onClick={() => onNext(result.images)}>이대로 완성하기</NextButton>
        )}
      </Footer>
    </Screen>
  );
}
