import { InternalSquadEntity } from '@modules/internal-squads/entities';

import { BaseUserEntity } from './base-users.entity';
import { IUserTrafficLimitRaw, UserTrafficLimitEntity } from './user-traffic-limit.entity';
import { UserTrafficEntity } from './user-traffic.entity';

interface IActiveInternalSquads {
    activeInternalSquads?: Omit<
        InternalSquadEntity,
        'createdAt' | 'tags' | 'updatedAt' | 'viewPosition'
    >[];
}

interface ITrafficLimits {
    trafficLimits?: (UserTrafficLimitEntity | IUserTrafficLimitRaw)[];
}

export class UserEntity extends BaseUserEntity {
    public readonly activeInternalSquads: Omit<
        InternalSquadEntity,
        'createdAt' | 'tags' | 'updatedAt' | 'viewPosition'
    >[];
    public readonly userTraffic: Omit<UserTrafficEntity, 'id'>;
    public readonly trafficLimits: UserTrafficLimitEntity[];

    constructor(user: BaseUserEntity & IActiveInternalSquads & ITrafficLimits & UserTrafficEntity) {
        super(user);

        Object.assign(this, user);

        this.userTraffic = new UserTrafficEntity({
            usedTrafficBytes: user.usedTrafficBytes,
            lifetimeUsedTrafficBytes: user.lifetimeUsedTrafficBytes,
            baseLifetimeUsedTrafficBytes: user.baseLifetimeUsedTrafficBytes,
            firstConnectedAt: user.firstConnectedAt,
            onlineAt: user.onlineAt,
            lastConnectedNodeUuid: user.lastConnectedNodeUuid,
            isBaseTrafficLimited: user.isBaseTrafficLimited,
        });

        this.activeInternalSquads = user.activeInternalSquads ?? [];
        this.trafficLimits = (user.trafficLimits ?? []).map((item) =>
            item instanceof UserTrafficLimitEntity ? item : new UserTrafficLimitEntity(item),
        );

        return this;
    }
}
