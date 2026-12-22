import { ConfigProfileInboundEntity } from '@modules/config-profiles/entities';

export interface IUserTrafficLimitStatus {
    categoryUuid: string;
    isLimited: boolean;
}

export class UserWithResolvedInboundEntity {
    public id: bigint;
    public trojanPassword: string;
    public vlessUuid: string;
    public ssPassword: string;

    public inbounds: ConfigProfileInboundEntity[];
    public readonly isBaseTrafficLimited: boolean;
    public readonly trafficLimitStatuses: IUserTrafficLimitStatus[];

    constructor(data: {
        id: bigint;
        trojanPassword: string;
        vlessUuid: string;
        ssPassword: string;
        inbounds: ConfigProfileInboundEntity[];
        isBaseTrafficLimited?: boolean;
        trafficLimitStatuses?: IUserTrafficLimitStatus[];
    }) {
        this.id = data.id;
        this.trojanPassword = data.trojanPassword;
        this.vlessUuid = data.vlessUuid;
        this.ssPassword = data.ssPassword;
        this.inbounds = data.inbounds;
        this.isBaseTrafficLimited = data.isBaseTrafficLimited ?? false;
        this.trafficLimitStatuses = data.trafficLimitStatuses ?? [];
    }
}
