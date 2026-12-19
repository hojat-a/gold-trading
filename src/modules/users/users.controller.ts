import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { UsersService } from './users.service';

class UserResponse {
  @ApiProperty({ example: '000000000000000000000001' })
  id: string;

  @ApiProperty({ example: 'Ali' })
  name: string;
}

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List seeded users (there is no sign-up or authentication)' })
  @ApiOkResponse({ type: [UserResponse] })
  async list(): Promise<UserResponse[]> {
    const users = await this.users.list();
    return users.map((user) => ({ id: user.id, name: user.name }));
  }
}
