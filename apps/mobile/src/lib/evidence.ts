import * as ImagePicker from 'expo-image-picker';
import { apiClient } from './api';

export interface UploadedEvidence {
  assetId: string;
  label: string;
}

/**
 * Prompts the player to select an image from their device photo library and
 * uploads it via a short-lived server-signed evidence URL.
 */
export async function pickAndUploadEvidence(params: {
  tournamentId?: string;
  matchId?: string;
}): Promise<UploadedEvidence | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    throw new Error('Photo library permission is required to attach screenshot evidence.');
  }

  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    base64: true,
    quality: 0.7,
    allowsEditing: false,
  });

  if (picked.canceled || !picked.assets?.[0]) {
    return null;
  }

  const asset = picked.assets[0];
  if (!asset.base64) {
    throw new Error('Unable to read image data from the selected screenshot.');
  }

  const rawMime = asset.mimeType ?? 'image/jpeg';
  const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
    rawMime === 'image/png'
      ? 'image/png'
      : rawMime === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

  const approxBytes = Math.max(1, Math.ceil((asset.base64.length * 3) / 4));
  const signed = await apiClient.request<{
    assetId: string;
    uploadUrl: string;
  }>('/api/v1/evidence/sign-upload', {
    method: 'POST',
    body: {
      tournamentId: params.tournamentId,
      matchId: params.matchId,
      mimeType,
      byteSize: approxBytes,
    },
  });

  await apiClient.request(signed.uploadUrl, {
    method: 'PUT',
    body: { base64Content: asset.base64 },
  });

  return {
    assetId: signed.assetId,
    label: asset.fileName ?? `Screenshot (${Math.round(approxBytes / 1024)} KB)`,
  };
}
