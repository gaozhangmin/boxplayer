import {nativeCall} from '@/platform/native'
import {requireMediaAcquisitionPro} from '../../utils/usageLimit'
import type {CreateMediaAcquisitionRunInput,MediaAcquisitionRunView,MediaAcquisitionState} from '@shared/types/mediaAcquisition'
export const listMediaAcquisitionStates=()=>nativeCall<MediaAcquisitionState[]>('boxplayer_request',{method:'listStates',args:{}})
export function createMediaAcquisitionRun(input:CreateMediaAcquisitionRunInput):Promise<MediaAcquisitionRunView>{requireMediaAcquisitionPro();return nativeCall('boxplayer_request',{method:'createRun',args:{input}})}
export {
 listAcquisitionRuns as listMediaAcquisitionRuns,
 cancelAcquisitionRun as cancelMediaAcquisitionRun,
 retryAcquisitionRun as retryMediaAcquisitionRun,
 clearCompletedAcquisitionRuns as clearCompletedMediaAcquisitionRuns,
 listAcquisitionTracking as listMediaAcquisitionTracking,
 endAcquisitionTracking as endMediaAcquisitionTracking,
 runAcquisitionPatrol as runMediaAcquisitionTrackingPatrol,
 listAcquisitionNotifications as listMediaAcquisitionNotifications,
 clearAcquisitionNotifications as clearMediaAcquisitionNotifications,
 markAcquisitionNotificationsRead as markMediaAcquisitionNotificationsRead
} from '@/features/acquisition/client'
