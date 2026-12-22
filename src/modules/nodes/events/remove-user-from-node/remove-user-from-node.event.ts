import type { INodeRemovalFilter } from '../../repositories/nodes.repository';

export class RemoveUserFromNodeEvent {
    constructor(
        public readonly id: bigint,
        public readonly vlessUuid: string,
        public readonly nodeFilter?: INodeRemovalFilter,
    ) {}
}
