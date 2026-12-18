import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { CreativeFitPreview } from '../../components/admin/creative-fit-preview';
import { campaignLayoutSelection } from '../../lib/admin/campaign-layout-selection';
import type { PreviewLayout } from '../../lib/admin/creative-fit';

const initial = campaignLayoutSelection('THREE_ZONE_AD_SPONSOR_QR_V1');

function Fixture() {
  const [playbackLayout, setPlaybackLayout] = useState<PreviewLayout>(initial.campaignLayout);
  const [previewLayout, setPreviewLayout] = useState<PreviewLayout>(initial.previewLayout);
  const [slot, setSlot] = useState<'MAIN' | 'SPONSORED'>('MAIN');
  const selectLayout = (layout: PreviewLayout) => {
    const selection = campaignLayoutSelection(layout);
    setPlaybackLayout(selection.campaignLayout);
    setPreviewLayout(selection.previewLayout);
  };

  return <main className="mx-auto max-w-5xl p-8">
    <h1 className="mb-4 text-lg font-bold">Local campaign layout preview</h1>
    <label>Campaign playback layout<select aria-label="Campaign playback layout" value={playbackLayout} onChange={event => selectLayout(event.target.value as PreviewLayout)}>
      <option value="SCREEN_ASSIGNED">Use each screen’s assigned layout</option>
      <option value="FOUR_ZONE">Four-zone contract v2</option>
      <option value="FOUR_ZONE_V3">Map-enabled four-zone V3</option>
      <option value="THREE_ZONE_AD_SPONSOR_QR_V1">Three-zone Main + Sponsored + QR</option>
      <option value="SPLIT_50_25_25">Split-screen</option>
      <option value="FULLSCREEN_AD">Fullscreen ad</option>
    </select></label>
    <p data-testid="saved-playback-layout">Saved playback layout: {playbackLayout}</p>
    <label>Preview creative slot<select aria-label="Preview creative slot" value={slot} onChange={event => setSlot(event.target.value as 'MAIN' | 'SPONSORED')}>
      <option value="MAIN">Main</option><option value="SPONSORED">Sponsored</option>
    </select></label>
    <CreativeFitPreview file={null} layout={previewLayout} slot={slot} onLayoutChange={selectLayout} offer={{ brandName: 'Fixture Brand', offerTitle: 'Approved offer preview', offerValue: '10% OFF', ctaLabel: 'SCAN TO EXPLORE' }}/>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Fixture/>);
